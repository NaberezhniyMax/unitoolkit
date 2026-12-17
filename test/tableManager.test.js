const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');

process.env.DB_PATH = path.join(os.tmpdir(), `poker-tm-${process.pid}.db`);
const { getDb } = require('../src/utils/db');
const economy = require('../src/utils/economyStore');
const store = require('../src/games/poker/pokerStore');
const manager = require('../src/games/poker/tableManager');

store.init();
const sent = new Map(); // userId -> сообщения
const notified = [];
const online = new Set();
manager.configure({
  speed: 0.002,
  send: (userId, msg) => { if (!sent.has(userId)) sent.set(userId, []); sent.get(userId).push(JSON.parse(JSON.stringify(msg))); },
  notify: (userId, text) => notified.push([userId, text]),
  isOnline: (userId) => online.has(userId),
  logError: () => {},
});

let nextUser = 1000;
const newUser = (balance = 10000, name = 'Игрок') => { const id = nextUser++; economy.setBalance(id, balance); online.add(id); return { id, name }; };
const waitFor = async (fn, ms = 6000, label = '') => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 5)); }
  throw new Error(`waitFor timeout ${label}`);
};
const ledgerOf = (id, type) => getDb().prepare('SELECT * FROM poker_ledger WHERE user_id = ?' + (type ? ' AND type = ?' : '')).all(...(type ? [id, type] : [id]));
const lastSnap = (id) => [...(sent.get(id) || [])].reverse().find((m) => m.t === 'snapshot');

/** «Клиент»: на каждый снимок со своим ходом делает действие по политике (через action с handId и seq). */
function autoPlayer(user, tableId, policy = 'call') {
  const state = { stop: false, acted: 0 };
  const tick = async () => {
    if (state.stop) return;
    const snap = lastSnap(user.id);
    if (snap && snap.tableId === tableId && snap.turn && snap.me && snap.turn.seat === snap.me.seat && snap.me.legal && state.lastTurn !== `${snap.handId}:${snap.turn.seq}`) {
      state.lastTurn = `${snap.handId}:${snap.turn.seq}`;
      const la = snap.me.legal;
      const type = policy === 'fold' ? (la.canCheck ? 'check' : 'fold') : (la.canCheck ? 'check' : 'call');
      try { await manager.action(user.id, tableId, { handId: snap.handId, seq: snap.turn.seq, actionId: `a${user.id}-${state.acted}-${Date.now()}`, type }); state.acted += 1; } catch (err) { /* устаревшее - придёт новый снимок */ }
    }
    setTimeout(tick, 4);
  };
  tick();
  return state;
}

const botsTable = (user, extra = {}) => manager.createTable({ user, mode: 'bots', sb: 5, bb: 10, buyin: 500, seats: 3, botLevel: 'easy', turnSeconds: 20, ...extra });

test('cleanName убирает управляющие и невидимые символы и режет длину', () => {
  assert.equal(manager.cleanName('  Вася\u0000\u202E  Пупкин  '), 'Вася Пупкин');
  assert.equal(manager.cleanName('x'.repeat(100)).length, 24);
  assert.equal(manager.cleanName('\u200B\u200B'), 'Игрок');
});

test('стол с ботами: buy-in списан и записан в ledger, раздачи идут, выход возвращает стек', async () => {
  const u = newUser(5000);
  const { tableId } = await botsTable(u);
  assert.equal(economy.getBalance(u.id), 4500);
  assert.equal(ledgerOf(u.id, 'buyin')[0].amount, -500);
  manager.attach(u.id, tableId);
  await manager.attach(u.id, tableId);
  const player = autoPlayer(u, tableId);
  const t = manager._tables.get(tableId);
  await waitFor(() => t.handNo >= 4 && t.phase === 'between', 15000, 'четыре раздачи');
  player.stop = true;
  await manager.leave(u.id, tableId);
  await waitFor(() => !manager._tables.has(tableId), 5000, 'закрытие стола');
  const seat = getDb().prepare('SELECT * FROM poker_seats WHERE table_id = ?').all(tableId);
  assert.equal(seat.length, 0);
  const cash = ledgerOf(u.id, 'cashout');
  assert.equal(cash.length, 1);
  assert.equal(economy.getBalance(u.id), 4500 + cash[0].amount);
  assert.equal(store.flags(50).filter((f) => f.kind === 'invariant').length, 0, 'инвариант фишек не нарушался: ' + JSON.stringify(store.flags(5)));
  assert.ok(store.statsOf(u.id).hands >= 3);
});

test('приватность: чужие карты и колода не попадают клиенту до вскрытия', async () => {
  const u = newUser(5000);
  const { tableId } = await botsTable(u, { seats: 4 });
  await manager.attach(u.id, tableId);
  const player = autoPlayer(u, tableId);
  const t = manager._tables.get(tableId);
  await waitFor(() => t.handNo >= 5 && t.phase === 'between', 20000, 'пять раздач');
  player.stop = true;
  const msgs = sent.get(u.id).filter((m) => m.tableId === tableId || m.t === 'snapshot' || m.event);
  const revealed = new Map(); // handId -> Set карт, вскрытых по правилам
  const readReveal = (m) => {
    const hands = m.event?.type === 'showdown' ? m.event.hands : m.event?.type === 'payout' ? null : null;
    const hid = lastHandId;
    if (hands) Object.values(hands).forEach((h) => h.hole.forEach((c) => { if (!revealed.has(hid)) revealed.set(hid, new Set()); revealed.get(hid).add(c); }));
  };
  let lastHandId = null;
  sent.get(u.id).forEach((m) => { if (m.t === 'snapshot' && m.tableId === tableId) lastHandId = m.handId; readReveal(m); if (m.result?.hands) Object.values(m.result.hands).forEach((h) => h.hole.forEach((c) => { if (!revealed.has(m.handId)) revealed.set(m.handId, new Set()); revealed.get(m.handId).add(c); })); });
  const raw = JSON.stringify(sent.get(u.id));
  assert.ok(!/"deck"/.test(raw), 'колода не передаётся');
  let checked = 0;
  sent.get(u.id).filter((m) => m.t === 'snapshot' && m.tableId === tableId).forEach((snap) => {
    snap.seats.filter((s) => s && !s.me).forEach((s) => {
      s.hole.forEach((c) => {
        if (c === null) return;
        checked += 1;
        assert.ok(revealed.get(snap.handId)?.has(c), `карта соперника ${c} показана до вскрытия (раздача ${snap.handId})`);
      });
    });
    if (snap.me && snap.board) assert.ok(snap.board.length <= 5);
  });
  assert.ok(checked >= 0);
  await manager.leave(u.id, tableId).catch(() => {});
});

test('идемпотентность: повторный actionId не выполняется дважды; устаревший seq и handId отклоняются', async () => {
  const host = newUser(5000); const guest = newUser(5000);
  const { tableId, code } = await manager.createTable({ user: host, mode: 'friends', sb: 5, bb: 10, buyin: 500, seats: 2, turnSeconds: 60 });
  await manager.joinTable({ user: guest, code, buyin: 500 });
  await manager.attach(host.id, tableId); await manager.attach(guest.id, tableId);
  const t = manager._tables.get(tableId);
  const snapOf = (u) => lastSnap(u.id);
  await waitFor(() => { const a = snapOf(host); const b = snapOf(guest); return (a?.turn && a.me?.legal) || (b?.turn && b.me?.legal); }, 6000, 'первый ход');
  const actor = (snapOf(host)?.me?.legal ? host : guest);
  const snap = snapOf(actor);
  await assert.rejects(() => manager.action(actor.id, tableId, { handId: 'wrong', seq: snap.turn.seq, actionId: 'x1', type: 'call' }), /сменилась/);
  await assert.rejects(() => manager.action(actor.id, tableId, { handId: snap.handId, seq: snap.turn.seq + 5, actionId: 'x2', type: 'call' }), /устарел/);
  const before = t.hand.log.length;
  const r1 = await manager.action(actor.id, tableId, { handId: snap.handId, seq: snap.turn.seq, actionId: 'dup-1', type: 'call' });
  const r2 = await manager.action(actor.id, tableId, { handId: snap.handId, seq: snap.turn.seq, actionId: 'dup-1', type: 'call' });
  assert.equal(r1.ok, true);
  assert.equal(r2.duplicate, true);
  assert.equal(t.hand.log.length, before + 1, 'действие применено ровно один раз');
  await manager.closeTableByAdmin(tableId);
});

test('гонка за последнее место: ровно один игрок садится, второй не теряет деньги', async () => {
  const host = newUser(5000); const a = newUser(5000); const b = newUser(5000);
  const { code } = await manager.createTable({ user: host, mode: 'friends', sb: 5, bb: 10, buyin: 500, seats: 2, turnSeconds: 60 });
  const results = await Promise.allSettled([manager.joinTable({ user: a, code, buyin: 300 }), manager.joinTable({ user: b, code, buyin: 300 })]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const loser = results[0].status === 'rejected' ? a : b;
  const winner = loser === a ? b : a;
  assert.equal(economy.getBalance(loser.id), 5000);
  assert.equal(ledgerOf(loser.id).length, 0);
  assert.equal(economy.getBalance(winner.id), 4700);
  assert.match(String(results.find((r) => r.status === 'rejected').reason.message), /нет свободных мест/);
  assert.ok(notified.some(([id, text]) => id === host.id && /присоединился/.test(text)));
  manager.resetForTests();
});

test('недостаточно средств: места нет, баланс и ledger не тронуты', async () => {
  const host = newUser(5000); const poor = newUser(50);
  const { code } = await manager.createTable({ user: host, mode: 'friends', sb: 5, bb: 10, buyin: 500, seats: 3, turnSeconds: 60 });
  await assert.rejects(() => manager.joinTable({ user: poor, code, buyin: 300 }), /Недостаточно средств/);
  assert.equal(economy.getBalance(poor.id), 50);
  assert.equal(ledgerOf(poor.id).length, 0);
  const t = [...manager._tables.values()].find((x) => x.code === code);
  assert.equal(t.seats.filter(Boolean).length, 1);
  await assert.rejects(() => manager.joinTable({ user: newUser(), code, buyin: 5 }), /Buy-in/);
  assert.equal(economy.getBalance(host.id), 4500);
  manager.resetForTests();
});

test('таймаут хода: автофолд/чек, после двух пропусков игрок уходит в sit_out', async () => {
  const host = newUser(5000); const guest = newUser(5000);
  const { tableId, code } = await manager.createTable({ user: host, mode: 'friends', sb: 5, bb: 10, buyin: 500, seats: 2, turnSeconds: 20 });
  await manager.joinTable({ user: guest, code, buyin: 500 });
  await manager.attach(host.id, tableId); await manager.attach(guest.id, tableId);
  const t = manager._tables.get(tableId);
  await waitFor(() => t.seats.filter(Boolean).some((s) => s.status === 'sit_out'), 15000, 'sit_out после двух пропущенных ходов');
  assert.ok(t.handNo >= 3, 'раздачи шли сами благодаря автоходам');
  await manager.closeTableByAdmin(tableId);
});

test('выход посреди раздачи: автофолд, фишки возвращаются после раздачи', async () => {
  const u = newUser(5000);
  const { tableId } = await botsTable(u);
  await manager.attach(u.id, tableId);
  const t = manager._tables.get(tableId);
  await waitFor(() => t.hand && !t.hand.done && t.hand.players.some((p) => t.seats[p.seat]?.userId === u.id), 8000, 'идёт раздача');
  const r = await manager.leave(u.id, tableId);
  assert.ok(r.leaving || r.left);
  await waitFor(() => !manager._tables.has(tableId), 12000, 'стол закрыт после ухода');
  const cash = ledgerOf(u.id, 'cashout');
  assert.equal(cash.length, 1);
  assert.equal(economy.getBalance(u.id), 4500 + cash[0].amount);
  assert.ok(cash[0].amount > 0 && cash[0].amount <= 500, 'вернулся стек без вложенных в раздачу блайндов');
});

test('перезапуск после аварии: фишки возвращаются ровно на начало раздачи, игрок получает уведомление', async () => {
  const host = newUser(5000); const guest = newUser(5000);
  const { tableId, code } = await manager.createTable({ user: host, mode: 'friends', sb: 5, bb: 10, buyin: 700, seats: 2, turnSeconds: 60 });
  await manager.joinTable({ user: guest, code, buyin: 400 });
  const t = manager._tables.get(tableId);
  await waitFor(() => t.hand && !t.hand.done && t.hand.log.length >= 0 && t.hand.players.some((p) => p.total > 0), 8000, 'раздача началась');
  // «падение сервера»: память потеряна, БД осталась
  manager.resetForTests();
  const rec = manager.recover();
  assert.equal(rec.tables >= 1, true);
  assert.equal(economy.getBalance(host.id), 5000, 'хост получил весь стек обратно');
  assert.equal(economy.getBalance(guest.id), 5000);
  assert.equal(ledgerOf(host.id, 'refund')[0].amount, 700);
  assert.deepEqual(store.takeNotices(host.id).map((n) => n.type), ['restart']);
  assert.equal(getDb().prepare("SELECT status FROM poker_tables WHERE id = ?").get(tableId).status, 'closed');
  assert.equal(manager.recover().tables, 0, 'повторный recover ничего не делает - двойного возврата нет');
  assert.equal(economy.getBalance(host.id), 5000);
});

test('плановое завершение (SIGTERM): стеки уходят на баланс, клиенты получают table_closed', async () => {
  const u = newUser(5000);
  const { tableId } = await botsTable(u);
  await manager.attach(u.id, tableId);
  await waitFor(() => manager._tables.get(tableId).hand, 8000, 'раздача');
  manager.shutdown();
  assert.equal(economy.getBalance(u.id), 5000, 'ставки текущей раздачи возвращены');
  assert.ok(sent.get(u.id).some((m) => m.t === 'table_closed' && m.reason === 'restart'));
  assert.equal(manager._tables.size, 0);
});

test('выигрыш у ботов ограничен суточным лимитом эмиссии', async () => {
  store.saveSettings({ botDailyWinLimit: 100 });
  const u = newUser(5000);
  const { tableId } = await botsTable(u);
  const t = manager._tables.get(tableId);
  t.seats[0].stack = 900; // как будто выиграли 400 у ботов
  const r = await manager.leave(u.id, tableId);
  await waitFor(() => !manager._tables.has(tableId) || r.credited !== undefined, 8000);
  assert.equal(economy.getBalance(u.id), 4500 + 600, 'зачислено 500 + 100 (лимит), остальное не превращается в валюту');
  store.saveSettings({ botDailyWinLimit: 20000 });
});

test('закрытие стола админом возвращает фишки и пишет уведомление', async () => {
  const host = newUser(5000);
  const { tableId } = await manager.createTable({ user: host, mode: 'friends', sb: 5, bb: 10, buyin: 600, seats: 3, turnSeconds: 60 });
  await manager.closeTableByAdmin(tableId);
  assert.equal(economy.getBalance(host.id), 5000);
  assert.equal(store.takeNotices(host.id)[0].type, 'closed');
  await assert.rejects(() => manager.attach(host.id, tableId), /не найден/);
});

test('лимит одновременных столов и допустимые параметры', async () => {
  const u = newUser(50000);
  store.saveSettings({ maxTablesPerUser: 1 });
  await manager.createTable({ user: u, mode: 'friends', sb: 5, bb: 10, buyin: 300, seats: 3, turnSeconds: 60 });
  await assert.rejects(() => manager.createTable({ user: u, mode: 'friends', sb: 5, bb: 10, buyin: 300, seats: 3 }), /не больше чем за 1/);
  store.saveSettings({ maxTablesPerUser: 2 });
  await assert.rejects(() => manager.createTable({ user: newUser(), mode: 'friends', sb: 7, bb: 14, buyin: 300 }), /уровня блайндов нет/);
  await assert.rejects(() => manager.createTable({ user: newUser(), mode: 'friends', sb: 5, bb: 10, buyin: 99999 }), /Buy-in/);
  await assert.rejects(() => manager.createTable({ user: newUser(), mode: 'friends', sb: 5, bb: 10, buyin: 300, seats: 12 }), /Мест за столом/);
  manager.resetForTests();
});
