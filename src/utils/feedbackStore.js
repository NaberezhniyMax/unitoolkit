const { readJson, writeJson } = require('./dataStore');

const FILE_NAME = 'feedback.json';
const MAX_ENTRIES = 500;
const MAX_MESSAGES_PER_THREAD = 50;

const STATUS_NEW = 'new'; // последнее слово за пользователем - админ ещё не ответил
const STATUS_ANSWERED = 'answered'; // последнее слово за админом

/**
 * Файл хранится как { nextId, entries }. Старый формат (массив отзывов без id) мигрируется
 * при чтении: отзыву присваивается номер и одно сообщение в переписке; такие отзывы считаются
 * ещё не отвеченными.
 */
function loadDb() {
  const raw = readJson(FILE_NAME, { nextId: 1, entries: [] });

  if (Array.isArray(raw)) {
    let nextId = 1;
    const entries = raw.map((old) => ({
      id: nextId++,
      userId: old.userId,
      username: old.username || null,
      firstName: old.firstName || null,
      status: STATUS_NEW,
      createdAt: old.createdAt,
      updatedAt: old.createdAt,
      messages: [{ from: 'user', text: old.text, at: old.createdAt }],
    }));
    return { nextId, entries };
  }

  return { nextId: raw.nextId || 1, entries: Array.isArray(raw.entries) ? raw.entries : [] };
}

function saveDb(db) {
  writeJson(FILE_NAME, { nextId: db.nextId, entries: db.entries.slice(-MAX_ENTRIES) });
}

/**
 * Сохраняет сообщение пользователя. Если указан parentId (пользователь отвечает на ответ
 * админа) и это его собственный отзыв - сообщение дописывается в ту же переписку и она
 * снова становится "новой"; иначе создаётся новый отзыв.
 * @returns {object} отзыв (новый или дополненный)
 */
function addFeedback({ userId, username, firstName, text, parentId }) {
  const db = loadDb();
  const now = new Date().toISOString();
  const parent = parentId ? db.entries.find((e) => e.id === Number(parentId) && String(e.userId) === String(userId)) : null;

  if (parent) {
    parent.messages.push({ from: 'user', text, at: now });
    parent.messages = parent.messages.slice(-MAX_MESSAGES_PER_THREAD);
    parent.status = STATUS_NEW;
    parent.updatedAt = now;
    parent.username = username || parent.username;
    saveDb(db);
    return parent;
  }

  const entry = {
    id: db.nextId,
    userId,
    username: username || null,
    firstName: firstName || null,
    status: STATUS_NEW,
    createdAt: now,
    updatedAt: now,
    messages: [{ from: 'user', text, at: now }],
  };
  db.entries.push(entry);
  db.nextId += 1;
  saveDb(db);
  return entry;
}

/** Добавляет ответ админа в переписку и помечает отзыв как отвеченный. Возвращает отзыв или null. */
function addAdminReply(id, text) {
  const db = loadDb();
  const entry = db.entries.find((e) => e.id === Number(id));
  if (!entry) return null;

  const now = new Date().toISOString();
  entry.messages.push({ from: 'admin', text, at: now });
  entry.messages = entry.messages.slice(-MAX_MESSAGES_PER_THREAD);
  entry.status = STATUS_ANSWERED;
  entry.updatedAt = now;
  saveDb(db);
  return entry;
}

function getFeedbackById(id) {
  return loadDb().entries.find((e) => e.id === Number(id)) || null;
}

/** Отзывы (новые по активности сверху). status: 'new' | 'answered' | null (все). */
function listFeedback(status = null) {
  return loadDb().entries
    .filter((e) => !status || e.status === status)
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
}

function getFeedbackCount(status = null) {
  return listFeedback(status).length;
}

module.exports = {
  STATUS_NEW,
  STATUS_ANSWERED,
  addFeedback,
  addAdminReply,
  getFeedbackById,
  listFeedback,
  getFeedbackCount,
};
