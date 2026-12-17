const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');

process.env.DB_PATH = path.join(os.tmpdir(), `poker-store-${process.pid}.db`);
const { getDb } = require('../src/utils/db');
const economy = require('../src/utils/economyStore');
const store = require('../src/games/poker/pokerStore');
const manager = require('../src/games/poker/tableManager');
const { createPokerRouter } = require('../src/web/routes/poker');
const { cardToStr } = require('../src/games/poker/engine/deck');

store.init();
manager.configure({ speed: 0.002, send: () => {}, isOnline: () => true, logError: () => {} });

test('настройки: допустимые значения сохраняются, мусор отклоняется с понятной причиной', () => {
  assert.equal(store.saveSettings({ botDailyWinLimit: 5000 }).ok, true);
  assert.equal(store.getSettings().botDailyWinLimit, 5000);
  const bad = store.saveSettings({ levels: [{ sb: 10, bb: 20, min: 50, max: 100 }], maxSeats: 9, nonsense: 1, turnSeconds: [1] });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length >= 3, bad.errors.join('|'));
  assert.equal(store.getSettings().maxSeats, 6, 'после отказа настройки не изменились');
  assert.equal(store.saveSettings({ levels: [{ sb: 10, bb: 20, min: 400, max: 4000 }] }).ok, true);
  assert.equal(store.getSettings().levels.length, 1);
  store.saveSettings({ levels: store.DEFAULT_SETTINGS.levels, botDailyWinLimit: 20000 });
});

test('ledger: buy-in откатывается целиком при ошибке в той же транзакции', () => {
  economy.setBalance(7001, 1000);
  assert.throws(() => store.buyIn({ userId: 7001, amount: 300, tableId: 't', mode: 'friends' }, () => { throw new Error('сбой записи места'); }), /сбой записи/);
  assert.equal(economy.getBalance(7001), 1000);
  assert.equal(getDb().prepare('SELECT COUNT(*) n FROM poker_ledger WHERE user_id = 7001').get().n, 0);
  assert.throws(() => store.buyIn({ userId: 7001, amount: 5000, tableId: 't', mode: 'friends' }), store.FundsError);
  assert.throws(() => store.buyIn({ userId: 7001, amount: -5, tableId: 't', mode: 'friends' }), store.FundsError);
  assert.equal(economy.getBalance(7001), 1000);
});

test('ledger: баланс до и после совпадает с реальным, суммы связаны', () => {
  economy.setBalance(7002, 2000);
  store.buyIn({ userId: 7002, amount: 500, tableId: 'tt', mode: 'friends' });
  store.cashOut({ userId: 7002, stack: 650, tableId: 'tt', mode: 'friends', invested: 500 });
  const rows = getDb().prepare('SELECT * FROM poker_ledger WHERE user_id = 7002 ORDER BY id').all();
  assert.deepEqual(rows.map((r) => [r.type, r.amount, r.balance_before, r.balance_after]), [['buyin', -500, 2000, 1500], ['cashout', 650, 1500, 2150]]);
  assert.equal(economy.getBalance(7002), 2150);
});

test('purgeOldHands удаляет детали старых раздач, но не статистику и не ledger', async () => {
  economy.setBalance(7003, 5000);
  const u = { id: 7003, name: 'Стат' };
  const { tableId } = await manager.createTable({ user: u, mode: 'bots', sb: 5, bb: 10, buyin: 300, seats: 2, botLevel: 'easy', turnSeconds: 20 });
  await manager.attach(u.id, tableId);
  const t = manager._tables.get(tableId);
  // играем одну раздачу фолдом
  const end = Date.now() + 8000;
  while (t.handNo < 1 && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
  while (!(t.hand && t.hand.done) && Date.now() < end) {
    if (t.hand?.toAct === t.seats.findIndex((s) => s.userId === u.id) && t.turn) {
      try { await manager.action(u.id, tableId, { handId: t.hand.handId, seq: t.turnSeq, type: t.hand.players.some((p) => p.seat === t.hand.toAct && p.bet >= t.hand.currentBet) ? 'check' : 'fold' }); } catch (e) { /* гонка с таймером */ }
    }
    await new Promise((r) => setTimeout(r, 5));
  }
  await new Promise((r) => setTimeout(r, 30));
  const stats = store.statsOf(u.id);
  assert.ok(stats.hands >= 1);
  getDb().prepare('UPDATE poker_hands SET ended_at = ? WHERE ended_at IS NOT NULL').run(Date.now() - 40 * 86400000);
  assert.ok(store.purgeOldHands(30) >= 1);
  assert.equal(getDb().prepare('SELECT COUNT(*) n FROM poker_hands WHERE ended_at < ?').get(Date.now() - 31 * 86400000).n, 0);
  assert.equal(store.statsOf(u.id).hands, stats.hands, 'агрегаты сохраняются');
  assert.ok(getDb().prepare('SELECT COUNT(*) n FROM poker_ledger WHERE user_id = ?').get(u.id).n >= 1);
  await manager.closeTableByAdmin(tableId);
});

function call(router, method, url, userId, body) {
  return new Promise((resolve) => {
    const req = { method, url, body: body || {}, headers: {}, ip: '9.9.9.9', query: {}, auth: { user: { id: userId, first_name: 'Тест' }, isAdmin: true } };
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { resolve({ status: this.statusCode, body: d }); }, setHeader() {}, getHeader() {} };
    router.handle(req, res, () => resolve({ status: 404, body: null }));
  });
}

test('REST /hand: свои карты видны всегда, чужие - только если дошли до вскрытия; чужую раздачу открыть нельзя', async () => {
  const a = 7010; const b = 7011; const outsider = 7012;
  const handId = 'privacy-hand-1';
  const db = getDb();
  db.prepare('INSERT INTO poker_tables (id, code, host_id, mode, sb, bb, seats, turn_seconds, status, created_at) VALUES (?, ?, ?, ?, 5, 10, 3, 30, ?, ?)').run('tbl-priv', 'PRIV1', a, 'friends', 'closed', Date.now());
  db.prepare('INSERT INTO poker_hands (id, table_id, hand_no, button, board, result, started_at, ended_at) VALUES (?, ?, 1, 0, ?, ?, ?, ?)')
    .run(handId, 'tbl-priv', JSON.stringify([0, 1, 2, 3, 4]), JSON.stringify({ showdown: true, payouts: { 0: 100 }, pots: [{ amount: 100, winners: [0] }], hands: { 0: { name: 'pair', score: 1 } }, uncalled: null }), Date.now() - 2000, Date.now() - 1000);
  const ins = db.prepare('INSERT INTO poker_hand_players (hand_id, seat, user_id, bot_id, hole, invested, won, actions) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  ins.run(handId, 0, a, null, JSON.stringify([10, 11]), 50, 100, '[]');
  ins.run(handId, 1, b, null, JSON.stringify([20, 21]), 50, 0, '[]'); // сбросил: не вскрывался
  ins.run(handId, 2, null, 'bot-x', JSON.stringify([30, 31]), 0, 0, '[]');
  const router = createPokerRouter();
  const mine = await call(router, 'GET', `/hand/${handId}`, a);
  assert.equal(mine.status, 200);
  const byseat = Object.fromEntries(mine.body.players.map((p) => [p.seat, p]));
  assert.deepEqual(byseat[0].hole, [cardToStr(10), cardToStr(11)]);
  assert.equal(byseat[1].hole, null, 'карты сбросившего скрыты');
  assert.equal(byseat[2].hole, null);
  const theirs = await call(router, 'GET', `/hand/${handId}`, b);
  assert.deepEqual(theirs.body.players.find((p) => p.seat === 1).hole, [cardToStr(20), cardToStr(21)]);
  assert.equal(theirs.body.players.find((p) => p.seat === 0).hole.length, 2, 'у победителя шоудаун - карты видны');
  const stranger = await call(router, 'GET', `/hand/${handId}`, outsider);
  assert.equal(stranger.status, 403);
  assert.equal((await call(router, 'GET', '/hand/нет-такой', a)).status, 404);
});

test('REST: создание, информация по коду и вход; ошибки валидации отдают понятные статусы', async () => {
  const router = createPokerRouter(() => 'my_bot');
  economy.setBalance(7020, 5000); economy.setBalance(7021, 5000);
  const created = await call(router, 'POST', '/create', 7020, { mode: 'friends', sb: 10, bb: 20, buyin: 400, seats: 3, turnSeconds: 30, botCount: 0 });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.match(created.body.link, /my_bot\?start=poker_[A-Z0-9]{5}/);
  const info = await call(router, 'GET', `/table/${created.body.code}`, 7021);
  assert.equal(info.body.joinable, true);
  assert.equal(info.body.seatsTaken, 1);
  const joined = await call(router, 'POST', '/join', 7021, { code: created.body.code, buyin: 400 });
  assert.equal(joined.status, 200);
  assert.equal(joined.body.balance, 4600);
  assert.equal((await call(router, 'POST', '/join', 7021, { code: 'ZZZZZ', buyin: 400 })).status, 404);
  assert.equal((await call(router, 'POST', '/create', 7020, { mode: 'friends', sb: 10, bb: 20, buyin: 1, seats: 3 })).status, 400);
  assert.equal((await call(router, 'POST', '/create', 7020, { mode: 'friends', sb: 10, bb: 20, buyin: 400, seats: 3 })).status, 200, 'второй стол разрешён');
  const third = await call(router, 'POST', '/create', 7020, { mode: 'friends', sb: 10, bb: 20, buyin: 400, seats: 3 });
  assert.equal(third.status, 400);
  assert.equal(third.body.error, 'too_many_tables');
  const cfg = await call(router, 'GET', '/config', 7020);
  assert.equal(cfg.status, 200);
  assert.equal(cfg.body.myTables.length, 2);
  manager.resetForTests();
});
