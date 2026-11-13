const crypto = require('crypto');
const { readJson, writeJson } = require('./dataStore');
const { getStore } = require('./errorContext');
const { detectModule, classifyError, normalizeMessage } = require('./errorModule');

const FILE_NAME = 'errorLogs.json';
const MAX_ENTRIES = 2000; // страховка от разрастания файла, основная очистка - по возрасту
const RETENTION_DAYS = 20; // логи старше удаляются автоматически
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;
const MAX_STACK_LENGTH = 6000;
const MAX_MESSAGE_LENGTH = 400;

const STATUS_NEW = 'new';
const STATUS_DONE = 'done';

const ERROR_MODULES = ['Video', 'Audio', 'Images', 'Documents', 'Network', 'Fun', 'Utilities', 'Developer', 'Settings', 'Admin', 'Bot'];

// Ошибка, которая уже попала в лог (через console.error или bot.catch), повторно не пишется.
const alreadyLogged = new WeakSet();
let isLogging = false;

function fingerprintOf(module, type, message) {
  return crypto.createHash('sha1').update(`${module}|${type}|${normalizeMessage(message)}`).digest('hex').slice(0, 8);
}

/**
 * Файл хранится как { nextId, entries }. Старый формат (просто массив записей без id)
 * мигрируется при первом чтении: записям присваиваются номера, статус "Не обработана".
 */
function loadDb() {
  const raw = readJson(FILE_NAME, { nextId: 1, entries: [] });

  if (Array.isArray(raw)) {
    let nextId = 1;
    const entries = raw.map((old) => {
      const message = String(old.message || '').slice(0, MAX_MESSAGE_LENGTH);
      const type = classifyError({ message });
      return {
        id: nextId++,
        userId: old.context?.userId ?? null,
        module: 'Bot',
        type,
        message,
        stack: old.stack ? String(old.stack).slice(0, MAX_STACK_LENGTH) : null,
        status: STATUS_NEW,
        fingerprint: fingerprintOf('Bot', type, message),
        createdAt: old.createdAt || new Date().toISOString(),
        context: old.context || {},
      };
    });
    return { nextId, entries };
  }

  return { nextId: raw.nextId || 1, entries: Array.isArray(raw.entries) ? raw.entries : [] };
}

function saveDb(db) {
  writeJson(FILE_NAME, db);
}

function withoutExpired(entries, now = Date.now()) {
  return entries.filter((e) => now - new Date(e.createdAt).getTime() <= RETENTION_MS);
}

/**
 * Записывает ошибку в лог. Пользователь и модуль берутся из контекста текущего апдейта
 * (см. errorContext), но могут быть переопределены через extra. Не бросает исключений.
 */
function logError(err, extra = {}) {
  if (isLogging) return;
  if (err && typeof err === 'object') {
    if (alreadyLogged.has(err)) return;
    alreadyLogged.add(err);
  }

  isLogging = true;
  try {
    const store = getStore();
    if (store) store.failed = true;

    const ctx = extra.ctx || store?.ctx || null;
    const message = String(err?.message || err || 'Неизвестная ошибка').split('\n')[0].slice(0, MAX_MESSAGE_LENGTH);
    const module = extra.module || (ctx ? detectModule(ctx) : 'Bot');
    const type = extra.type || classifyError(err);

    const db = loadDb();
    const now = Date.now();
    const entries = withoutExpired(db.entries, now);

    entries.push({
      id: db.nextId,
      userId: extra.userId ?? ctx?.from?.id ?? null,
      module,
      type,
      message,
      stack: err?.stack ? String(err.stack).slice(0, MAX_STACK_LENGTH) : null,
      status: STATUS_NEW,
      fingerprint: fingerprintOf(module, type, message),
      createdAt: new Date(now).toISOString(),
      context: {
        updateType: extra.updateType || ctx?.updateType || null,
        callback: ctx?.callbackQuery?.data || null,
        label: extra.label || null,
      },
    });

    saveDb({ nextId: db.nextId + 1, entries: entries.slice(-MAX_ENTRIES) });
  } catch (writeErr) {
    process.stderr.write(`⚠️ Не удалось записать errorLogs.json: ${writeErr.message}\n`);
  } finally {
    isLogging = false;
  }
}

/**
 * Перехватывает console.error: все существующие `console.error('xxx error:', err)` в
 * инструментах начинают попадать в журнал без правки каждого из ~50 мест. Сообщения вне
 * обработки апдейта без объекта Error (старт бота и т.п.) в журнал не идут.
 */
function installConsoleCapture() {
  const original = console.error.bind(console);

  console.error = (...args) => {
    original(...args);
    if (isLogging) return;

    try {
      const errArg = args.find((a) => a instanceof Error);
      if (!errArg && !getStore()) return;

      const label = args.find((a) => typeof a === 'string') || null;
      const err = errArg || new Error(args.map((a) => (typeof a === 'string' ? a : String(a?.message || a))).join(' '));
      logError(err, { label: errArg ? label : null });
    } catch (captureErr) {
      // перехват не должен ломать обычный вывод в консоль
    }
  };
}

/** Удаляет записи старше RETENTION_DAYS. Возвращает, сколько записей удалено. */
function purgeOldErrors() {
  try {
    const db = loadDb();
    const kept = withoutExpired(db.entries);
    const removed = db.entries.length - kept.length;
    if (removed > 0) saveDb({ nextId: db.nextId, entries: kept });
    return removed;
  } catch (err) {
    process.stderr.write(`⚠️ Не удалось очистить старые логи: ${err.message}\n`);
    return 0;
  }
}

function matchesQuery(entry, query) {
  if (!query) return true;
  const q = query.toLowerCase().replace(/^#/, '');
  return [entry.id, entry.userId, entry.module, entry.type, entry.message, entry.context?.callback]
    .some((v) => v !== null && v !== undefined && String(v).toLowerCase().includes(q));
}

/**
 * Записи по фильтрам, новые сверху.
 * @param {{ module?: string|null, status?: string|null, query?: string|null }} filter
 */
function queryErrors(filter = {}) {
  purgeOldErrors();
  return loadDb().entries
    .filter((e) => (!filter.module || e.module === filter.module)
      && (!filter.status || e.status === filter.status)
      && matchesQuery(e, filter.query))
    .sort((a, b) => b.id - a.id);
}

/**
 * Группировка одинаковых ошибок (один модуль + тип + текст без чисел/путей).
 * Группы отсортированы по времени последнего повторения.
 */
function groupErrors(filter = {}) {
  const groups = new Map();

  queryErrors(filter).forEach((e) => {
    let g = groups.get(e.fingerprint);
    if (!g) {
      g = {
        key: e.fingerprint,
        module: e.module,
        type: e.type,
        message: e.message,
        count: 0,
        newCount: 0,
        users: new Set(),
        firstAt: e.createdAt,
        lastAt: e.createdAt,
        lastId: e.id,
      };
      groups.set(e.fingerprint, g);
    }
    g.count += 1;
    if (e.status === STATUS_NEW) g.newCount += 1;
    if (e.userId !== null && e.userId !== undefined) g.users.add(e.userId);
    if (e.createdAt < g.firstAt) g.firstAt = e.createdAt;
  });

  return [...groups.values()]
    .map((g) => ({ ...g, usersCount: g.users.size, users: undefined }))
    .sort((a, b) => b.lastId - a.lastId);
}

function getErrorById(id) {
  return loadDb().entries.find((e) => e.id === Number(id)) || null;
}

function setErrorStatus(id, status) {
  const db = loadDb();
  const entry = db.entries.find((e) => e.id === Number(id));
  if (!entry) return false;
  entry.status = status;
  saveDb(db);
  return true;
}

function deleteError(id) {
  const db = loadDb();
  const kept = db.entries.filter((e) => e.id !== Number(id));
  if (kept.length === db.entries.length) return false;
  saveDb({ nextId: db.nextId, entries: kept });
  return true;
}

function setGroupStatus(fingerprint, status) {
  const db = loadDb();
  let changed = 0;
  db.entries.forEach((e) => {
    if (e.fingerprint === fingerprint && e.status !== status) {
      e.status = status;
      changed += 1;
    }
  });
  if (changed) saveDb(db);
  return changed;
}

function deleteGroup(fingerprint) {
  const db = loadDb();
  const kept = db.entries.filter((e) => e.fingerprint !== fingerprint);
  const removed = db.entries.length - kept.length;
  if (removed) saveDb({ nextId: db.nextId, entries: kept });
  return removed;
}

/** Последняя запись группы - из неё берётся Stack Trace для просмотра. */
function getLatestInGroup(fingerprint) {
  return loadDb().entries.filter((e) => e.fingerprint === fingerprint).sort((a, b) => b.id - a.id)[0] || null;
}

function getErrorsCount(filter = {}) {
  return queryErrors(filter).length;
}

/** Полная очистка журнала. Нумерация продолжается, чтобы старые #id не переиспользовались. */
function clearErrors() {
  const db = loadDb();
  saveDb({ nextId: db.nextId, entries: [] });
}

module.exports = {
  ERROR_MODULES,
  RETENTION_DAYS,
  STATUS_NEW,
  STATUS_DONE,
  logError,
  installConsoleCapture,
  purgeOldErrors,
  queryErrors,
  groupErrors,
  getErrorById,
  setErrorStatus,
  deleteError,
  setGroupStatus,
  deleteGroup,
  getLatestInGroup,
  getErrorsCount,
  clearErrors,
};
