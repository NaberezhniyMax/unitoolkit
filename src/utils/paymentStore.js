const crypto = require('crypto');
const { getDb } = require('./db');

// Единый журнал платежей. Два способа оплаты:
//   stars - Telegram Stars: платёж приходит от Telegram уже оплаченным (status = 'paid'), Premium включается сам;
//   bank  - перевод на банку: пользователь нажимает «Я оплатил(а)» -> заявка (status = 'pending'),
//           администратор сверяет поступление и выдаёт Premium вручную -> 'approved' или 'rejected'.
const METHOD_STARS = 'stars';
const METHOD_BANK = 'bank';
const STATUS_PAID = 'paid';
const STATUS_PENDING = 'pending';
const STATUS_APPROVED = 'approved';
const STATUS_REJECTED = 'rejected';

const MAX_CLAIMS_PER_DAY = 3; // защита от спама заявками
const DAY_MS = 24 * 60 * 60 * 1000;

const SELECT = `
  SELECT p.*, u.username AS u_username, u.first_name AS u_first_name, u.last_name AS u_last_name
  FROM payments p LEFT JOIN users u ON u.id = p.user_id`;

function hydrate(row) {
  if (!row) return null;
  const name = [row.u_first_name, row.u_last_name].filter(Boolean).join(' ');
  return {
    id: row.id,
    userId: row.user_id,
    username: row.u_username || null,
    name: name || `id ${row.user_id}`,
    method: row.method,
    kind: row.kind,
    amount: row.amount,
    currency: row.currency,
    comment: row.comment || null,
    status: row.status,
    recurring: Boolean(row.recurring),
    threadId: row.thread_id || null,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at || null,
    resolvedBy: row.resolved_by || null,
  };
}

function getPayment(id) {
  return hydrate(getDb().prepare(`${SELECT} WHERE p.id = ?`).get(Number(id)));
}

/**
 * Страница платежей (новые сверху). Фильтры необязательны:
 *   method: 'stars' | 'bank'; status: 'pending' | 'approved' | 'rejected' | 'paid'; userId.
 */
function listPayments({ method = null, status = null, userId = null, limit = 20, offset = 0 } = {}) {
  const where = [];
  const args = [];
  if (method) { where.push('p.method = ?'); args.push(method); }
  if (status) { where.push('p.status = ?'); args.push(status); }
  if (userId) { where.push('p.user_id = ?'); args.push(Number(userId)); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = getDb().prepare(`SELECT COUNT(*) AS n FROM payments p ${clause}`).get(...args).n;
  const items = getDb()
    .prepare(`${SELECT} ${clause} ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`)
    .all(...args, Math.max(1, limit), Math.max(0, offset))
    .map(hydrate);
  return { total, items };
}

/** Сколько заявок на банку ждут проверки (бейдж в админ-панели). */
function pendingCount() {
  return getDb().prepare('SELECT COUNT(*) AS n FROM payments WHERE status = ?').get(STATUS_PENDING).n;
}

function pendingForUser(userId) {
  return hydrate(getDb().prepare(`${SELECT} WHERE p.user_id = ? AND p.status = ? ORDER BY p.id DESC LIMIT 1`).get(Number(userId), STATUS_PENDING));
}

/**
 * Заявка «я оплатил(а) на банку». Если у пользователя уже есть непроверенная заявка - возвращается она
 * (повторное нажатие не плодит дубликатов и не шлёт админам второе уведомление).
 * @returns {{ payment, created: boolean, tooMany?: boolean }}
 */
function createBankClaim({ userId, amount, currency, comment }, now = Date.now()) {
  const db = getDb();
  return db.transaction(() => {
    const open = pendingForUser(userId);
    if (open) return { payment: open, created: false };

    const recent = db.prepare('SELECT COUNT(*) AS n FROM payments WHERE user_id = ? AND method = ? AND created_at > ?')
      .get(Number(userId), METHOD_BANK, now - DAY_MS).n;
    if (recent >= MAX_CLAIMS_PER_DAY) return { payment: null, created: false, tooMany: true };

    const info = db.prepare(`
      INSERT INTO payments (charge_id, user_id, kind, amount, currency, payload, recurring, created_at, method, status, comment)
      VALUES (?, ?, 'premium', ?, ?, 'premium', 0, ?, ?, ?, ?)
    `).run(`bank:${crypto.randomUUID()}`, Number(userId), amount, currency, now, METHOD_BANK, STATUS_PENDING, comment);
    return { payment: getPayment(info.lastInsertRowid), created: true };
  })();
}

/**
 * Закрывает заявку (approved / rejected). Срабатывает ТОЛЬКО для заявки в статусе pending:
 * второй администратор, нажавший ту же кнопку, получит false и ничего не продлит повторно.
 */
function resolveBankPayment(id, status, adminId, now = Date.now()) {
  if (![STATUS_APPROVED, STATUS_REJECTED].includes(status)) throw new Error(`Недопустимый статус: ${status}`);
  return getDb().prepare(`
    UPDATE payments SET status = ?, resolved_by = ?, resolved_at = ?
    WHERE id = ? AND method = ? AND status = ?
  `).run(status, Number(adminId), now, Number(id), METHOD_BANK, STATUS_PENDING).changes > 0;
}

function setThread(id, threadId) {
  getDb().prepare('UPDATE payments SET thread_id = ? WHERE id = ?').run(Number(threadId), Number(id));
}

module.exports = {
  METHOD_STARS,
  METHOD_BANK,
  STATUS_PAID,
  STATUS_PENDING,
  STATUS_APPROVED,
  STATUS_REJECTED,
  MAX_CLAIMS_PER_DAY,
  getPayment,
  listPayments,
  pendingCount,
  pendingForUser,
  createBankClaim,
  resolveBankPayment,
  setThread,
};
