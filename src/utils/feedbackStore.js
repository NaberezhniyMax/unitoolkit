const { getDb } = require('./db');

const MAX_ENTRIES = 500;
const MAX_MESSAGES_PER_THREAD = 50;

const STATUS_NEW = 'new'; // последнее слово за пользователем - админ ещё не ответил
const STATUS_ANSWERED = 'answered'; // последнее слово за админом

/** Собирает отзыв в прежний формат { id, userId, ..., messages: [{ from, text, at }] }. */
function hydrate(row) {
  if (!row) return null;
  const messages = getDb()
    .prepare('SELECT author, text, at FROM feedback_messages WHERE feedback_id = ? ORDER BY id')
    .all(row.id)
    .map((m) => ({ from: m.author, text: m.text, at: m.at }));

  return {
    id: row.id,
    userId: row.user_id,
    username: row.username,
    firstName: row.first_name,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messages,
  };
}

function trimThread(feedbackId) {
  getDb().prepare(`
    DELETE FROM feedback_messages WHERE feedback_id = ? AND id NOT IN
      (SELECT id FROM feedback_messages WHERE feedback_id = ? ORDER BY id DESC LIMIT ?)
  `).run(feedbackId, feedbackId, MAX_MESSAGES_PER_THREAD);
}

/**
 * Сохраняет сообщение пользователя. Если указан parentId (пользователь отвечает на ответ
 * админа) и это его собственный отзыв - сообщение дописывается в ту же переписку и она
 * снова становится "новой"; иначе создаётся новый отзыв.
 * @returns {object} отзыв (новый или дополненный)
 */
function addFeedback({ userId, username, firstName, text, parentId }) {
  const db = getDb();
  const now = new Date().toISOString();

  return db.transaction(() => {
    const parent = parentId
      ? db.prepare('SELECT * FROM feedback WHERE id = ? AND user_id = ?').get(Number(parentId), String(userId))
      : null;

    if (parent) {
      db.prepare('INSERT INTO feedback_messages (feedback_id, author, text, at) VALUES (?, ?, ?, ?)').run(parent.id, 'user', text, now);
      trimThread(parent.id);
      db.prepare('UPDATE feedback SET status = ?, updated_at = ?, username = COALESCE(?, username) WHERE id = ?')
        .run(STATUS_NEW, now, username || null, parent.id);
      return hydrate(db.prepare('SELECT * FROM feedback WHERE id = ?').get(parent.id));
    }

    const info = db.prepare('INSERT INTO feedback (user_id, username, first_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(String(userId), username || null, firstName || null, STATUS_NEW, now, now);
    db.prepare('INSERT INTO feedback_messages (feedback_id, author, text, at) VALUES (?, ?, ?, ?)').run(info.lastInsertRowid, 'user', text, now);

    // Страховка от разрастания таблицы: храним последние MAX_ENTRIES отзывов.
    db.prepare('DELETE FROM feedback WHERE id <= ?').run(Number(info.lastInsertRowid) - MAX_ENTRIES);

    return hydrate(db.prepare('SELECT * FROM feedback WHERE id = ?').get(info.lastInsertRowid));
  })();
}

/** Добавляет ответ админа в переписку и помечает отзыв как отвеченный. Возвращает отзыв или null. */
function addAdminReply(id, text) {
  const db = getDb();
  const entry = db.prepare('SELECT * FROM feedback WHERE id = ?').get(Number(id));
  if (!entry) return null;

  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare('INSERT INTO feedback_messages (feedback_id, author, text, at) VALUES (?, ?, ?, ?)').run(entry.id, 'admin', text, now);
    trimThread(entry.id);
    db.prepare('UPDATE feedback SET status = ?, updated_at = ? WHERE id = ?').run(STATUS_ANSWERED, now, entry.id);
  })();

  return hydrate(db.prepare('SELECT * FROM feedback WHERE id = ?').get(entry.id));
}

/**
 * Переписка, которую первым начинает администратор (например, по платежу): первое сообщение - от админа,
 * статус сразу 'answered'. Когда пользователь ответит кнопкой «Ответить», она станет «новой» как обычный отзыв.
 */
function startAdminThread({ userId, username, firstName, text }) {
  const db = getDb();
  const now = new Date().toISOString();
  return db.transaction(() => {
    const info = db.prepare('INSERT INTO feedback (user_id, username, first_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(String(userId), username || null, firstName || null, STATUS_ANSWERED, now, now);
    db.prepare('INSERT INTO feedback_messages (feedback_id, author, text, at) VALUES (?, ?, ?, ?)').run(info.lastInsertRowid, 'admin', text, now);
    return hydrate(db.prepare('SELECT * FROM feedback WHERE id = ?').get(info.lastInsertRowid));
  })();
}

/** Удаляет переписку целиком (сообщения уходят каскадом). Нужна, если первое сообщение не удалось доставить. */
function deleteFeedback(id) {
  return getDb().prepare('DELETE FROM feedback WHERE id = ?').run(Number(id)).changes > 0;
}

function getFeedbackById(id) {
  return hydrate(getDb().prepare('SELECT * FROM feedback WHERE id = ?').get(Number(id)));
}

/** Отзывы (новые по активности сверху). status: 'new' | 'answered' | null (все). */
function listFeedback(status = null) {
  const rows = status
    ? getDb().prepare('SELECT * FROM feedback WHERE status = ? ORDER BY updated_at DESC, id DESC').all(status)
    : getDb().prepare('SELECT * FROM feedback ORDER BY updated_at DESC, id DESC').all();
  return rows.map(hydrate);
}

function getFeedbackCount(status = null) {
  const row = status
    ? getDb().prepare('SELECT COUNT(*) AS n FROM feedback WHERE status = ?').get(status)
    : getDb().prepare('SELECT COUNT(*) AS n FROM feedback').get();
  return row.n;
}

module.exports = {
  STATUS_NEW,
  STATUS_ANSWERED,
  addFeedback,
  addAdminReply,
  startAdminThread,
  deleteFeedback,
  getFeedbackById,
  listFeedback,
  getFeedbackCount,
};
