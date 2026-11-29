const { getDb } = require('../utils/db');
const { getBalance, setBalance } = require('../utils/economyStore');

// Ставки в играх с друзьями. Деньги списываются в момент старта партии и лежат в «банке» (таблица stake_escrow),
// а после партии банк выплачивается победителю (при ничьей - возвращается). Банк хранится в базе, поэтому
// перезапуск не «съедает» ставки: комнаты живут в памяти, и всё, что осталось в банке при старте, возвращается владельцам.
const MIN_BET = 10;
const MAX_BET = 100000;

let ready = false;
function db() {
  const d = getDb();
  if (!ready) {
    d.exec('CREATE TABLE IF NOT EXISTS stake_escrow (room TEXT NOT NULL, user_id INTEGER NOT NULL, amount INTEGER NOT NULL, PRIMARY KEY (room, user_id))');
    ready = true;
  }
  return d;
}

/** Нормализует ставку из запроса: 0 - без ставки, иначе целое число MIN_BET..MAX_BET. Бросает Error с текстом для игрока. */
function parseBet(value) {
  if (value === undefined || value === null || value === '' || Number(value) === 0) return 0;
  const bet = Number(value);
  if (!Number.isInteger(bet) || bet < MIN_BET || bet > MAX_BET) throw new Error(`Ставка: целое число от ${MIN_BET} до ${MAX_BET} или без ставки.`);
  return bet;
}

/** Списывает ставку со всех сразу или ни с кого. players: [{ userId, name }]. Бросает Error, кому не хватает. */
function hold(roomKey, players, amount) {
  const d = db();
  const short = players.filter((p) => getBalance(p.userId) < amount);
  if (short.length) throw new Error(short.length === players.length && players.length === 1
    ? 'Недостаточно баланса для ставки.'
    : `Не хватает баланса для ставки ${amount}: ${short.map((p) => p.name).join(', ')}.`);
  d.transaction(() => {
    players.forEach((p) => {
      setBalance(p.userId, getBalance(p.userId) - amount);
      d.prepare('INSERT OR REPLACE INTO stake_escrow (room, user_id, amount) VALUES (?, ?, ?)').run(roomKey, p.userId, amount);
    });
  })();
}

/** Выплачивает банк: payouts = { userId: сумма }. Остаток банка, не вошедший в выплаты, сгорает. Возвращает сколько получил каждый. */
function settle(roomKey, payouts) {
  const d = db();
  const rows = d.prepare('SELECT user_id FROM stake_escrow WHERE room = ?').all(roomKey);
  if (!rows.length) return {};
  d.transaction(() => {
    Object.entries(payouts).forEach(([userId, sum]) => { if (sum > 0) setBalance(Number(userId), getBalance(Number(userId)) + sum); });
    d.prepare('DELETE FROM stake_escrow WHERE room = ?').run(roomKey);
  })();
  return payouts;
}

/** Возвращает ставки тем, кто их внёс (комната закрыта до конца партии). */
function refund(roomKey) {
  const d = db();
  const rows = d.prepare('SELECT user_id, amount FROM stake_escrow WHERE room = ?').all(roomKey);
  if (!rows.length) return;
  d.transaction(() => {
    rows.forEach((r) => setBalance(r.user_id, getBalance(r.user_id) + r.amount));
    d.prepare('DELETE FROM stake_escrow WHERE room = ?').run(roomKey);
  })();
}

const heldTotal = (roomKey) => db().prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM stake_escrow WHERE room = ?').get(roomKey).n;

/** При старте сервера: всё, что осталось в банке от прошлого процесса, возвращается. */
function refundOrphans() {
  try {
    const d = db();
    const rows = d.prepare('SELECT room, user_id, amount FROM stake_escrow').all();
    if (!rows.length) return 0;
    d.transaction(() => {
      rows.forEach((r) => setBalance(r.user_id, getBalance(r.user_id) + r.amount));
      d.prepare('DELETE FROM stake_escrow').run();
    })();
    console.warn(`⚠️ Ставки: возвращено после перезапуска: ${rows.length}`);
    return rows.length;
  } catch (err) {
    console.error('refundOrphans:', err.message);
    return 0;
  }
}

module.exports = { MIN_BET, MAX_BET, parseBet, hold, settle, refund, heldTotal, refundOrphans };
