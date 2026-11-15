const crypto = require('crypto');
const { getDb } = require('./db');
const { getStore } = require('./errorContext');
const { detectModule, classifyError, normalizeMessage } = require('./errorModule');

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

function rowToEntry(r) {
  if (!r) return null;
  let context = {};
  try {
    context = r.context ? JSON.parse(r.context) : {};
  } catch (err) {
    context = {};
  }
  return {
    id: r.id,
    userId: r.user_id === null || r.user_id === undefined ? null : (Number.isNaN(Number(r.user_id)) ? r.user_id : Number(r.user_id)),
    module: r.module,
    type: r.type,
    message: r.message,
    stack: r.stack,
    status: r.status,
    fingerprint: r.fingerprint,
    createdAt: r.created_at,
    context,
  };
}

function cutoffIso(now = Date.now()) {
  return new Date(now - RETENTION_MS).toISOString();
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

    const userId = extra.userId ?? ctx?.from?.id ?? null;
    const db = getDb();
    const now = Date.now();

    db.prepare('DELETE FROM error_logs WHERE created_at < ?').run(cutoffIso(now));
    db.prepare(`INSERT INTO error_logs (user_id, module, type, message, stack, status, fingerprint, created_at, context)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      userId === null ? null : String(userId),
      module,
      type,
      message,
      err?.stack ? String(err.stack).slice(0, MAX_STACK_LENGTH) : null,
      STATUS_NEW,
      fingerprintOf(module, type, message),
      new Date(now).toISOString(),
      JSON.stringify({
        updateType: extra.updateType || ctx?.updateType || null,
        callback: ctx?.callbackQuery?.data || null,
        label: extra.label || null,
      }),
    );

    // Страховка от разрастания таблицы: оставляем последние MAX_ENTRIES записей.
    db.prepare('DELETE FROM error_logs WHERE id <= (SELECT MAX(id) FROM error_logs) - ?').run(MAX_ENTRIES);
  } catch (writeErr) {
    process.stderr.write(`⚠️ Не удалось записать журнал ошибок: ${writeErr.message}\n`);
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
    return getDb().prepare('DELETE FROM error_logs WHERE created_at < ?').run(cutoffIso()).changes;
  } catch (err) {
    process.stderr.write(`⚠️ Не удалось очистить старые логи: ${err.message}\n`);
    return 0;
  }
}

/**
 * Записи по фильтрам, новые сверху.
 * @param {{ module?: string|null, status?: string|null, query?: string|null }} filter
 */
function queryErrors(filter = {}) {
  purgeOldErrors();

  const where = [];
  const params = [];
  if (filter.module) { where.push('module = ?'); params.push(filter.module); }
  if (filter.status) { where.push('status = ?'); params.push(filter.status); }
  if (filter.query) {
    const q = `%${String(filter.query).toLowerCase().replace(/^#/, '').replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    where.push(`(CAST(id AS TEXT) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(user_id, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(module, '')) LIKE ? ESCAPE '\\'
      OR LOWER(COALESCE(type, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(message, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(context, '')) LIKE ? ESCAPE '\\')`);
    params.push(q, q, q, q, q, q);
  }

  const sql = `SELECT * FROM error_logs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC`;
  return getDb().prepare(sql).all(...params).map(rowToEntry);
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
  return rowToEntry(getDb().prepare('SELECT * FROM error_logs WHERE id = ?').get(Number(id)));
}

function setErrorStatus(id, status) {
  return getDb().prepare('UPDATE error_logs SET status = ? WHERE id = ?').run(status, Number(id)).changes > 0;
}

function deleteError(id) {
  return getDb().prepare('DELETE FROM error_logs WHERE id = ?').run(Number(id)).changes > 0;
}

function setGroupStatus(fingerprint, status) {
  return getDb().prepare('UPDATE error_logs SET status = ? WHERE fingerprint = ? AND status != ?').run(status, fingerprint, status).changes;
}

function deleteGroup(fingerprint) {
  return getDb().prepare('DELETE FROM error_logs WHERE fingerprint = ?').run(fingerprint).changes;
}

/** Последняя запись группы - из неё берётся Stack Trace для просмотра. */
function getLatestInGroup(fingerprint) {
  return rowToEntry(getDb().prepare('SELECT * FROM error_logs WHERE fingerprint = ? ORDER BY id DESC LIMIT 1').get(fingerprint));
}

function getErrorsCount(filter = {}) {
  return queryErrors(filter).length;
}

/** Полная очистка журнала. Нумерация продолжается (AUTOINCREMENT), старые #id не переиспользуются. */
function clearErrors() {
  getDb().prepare('DELETE FROM error_logs').run();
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
