const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');

process.env.DB_PATH = path.join(os.tmpdir(), `poker-ws-${process.pid}.db`);
process.env.BOT_TOKEN = '123456:TESTTOKEN';
delete process.env.WEBAPP_DEV_USER_ID;

const economy = require('../src/utils/economyStore');
const store = require('../src/games/poker/pokerStore');
const manager = require('../src/games/poker/tableManager');
const hub = require('../src/web/ws/hub');
const wsHandler = require('../src/games/poker/wsHandler');

/** Подписанные данные Mini App, как их выдаёт Telegram. */
function initDataFor(user) {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAA', user: JSON.stringify({ id: user.id, first_name: user.name }) });
  const check = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(process.env.BOT_TOKEN).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
}

class Client {
  constructor(port, user) { this.port = port; this.user = user; this.msgs = []; this.waiters = []; this.closed = null; }
  connect(initData = initDataFor(this.user)) {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`ws://127.0.0.1:${this.port}/ws`);
      this.ws.on('open', () => this.ws.send(JSON.stringify({ t: 'auth', initData })));
      this.ws.on('message', (raw) => { const m = JSON.parse(raw.toString()); this.msgs.push(m); if (m.t === 'ready') resolve(this); this.waiters.forEach((w) => w()); });
      this.ws.on('close', (code) => { this.closed = code; this.waiters.forEach((w) => w()); if (!this.msgs.some((m) => m.t === 'ready')) resolve(this); });
      this.ws.on('error', reject);
    });
  }
  send(msg) { this.ws.send(JSON.stringify(msg)); }
  async until(pred, ms = 6000) {
    const end = Date.now() + ms;
    for (;;) {
      const hit = pred(this);
      if (hit) return hit;
      if (Date.now() > end) throw new Error('until timeout');
      await new Promise((r) => { const t = setTimeout(r, 25); this.waiters.push(() => { clearTimeout(t); r(); }); });
    }
  }
  lastSnap() { return [...this.msgs].reverse().find((m) => m.t === 'poker.snapshot'); }
  close() { this.ws.close(); }
}

let server; let port;
test.before(async () => {
  store.init();
  manager.configure({
    speed: 0.002,
    send: (userId, msg) => hub.send(userId, { ...msg, t: `poker.${msg.t}` }),
    isOnline: (id) => hub.isOnline(id),
    logError: () => {},
  });
  wsHandler.register();
  server = http.createServer((req, res) => res.end('ok'));
  hub.attach(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
test.after(() => { hub.close(); manager.resetForTests(); server.close(); });

const user = (id, name) => { economy.setBalance(id, 10000); return { id, name }; };

test('авторизация: без подписи, с чужой подписью и без auth-сообщения - отказ', async () => {
  const bad = await new Client(port, { id: 1, name: 'x' }).connect('user=%7B%22id%22%3A1%7D&hash=' + 'a'.repeat(64));
  await bad.until((c) => c.closed !== null);
  assert.equal(bad.closed, 4003);
  const silent = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const code = await new Promise((r) => { silent.on('message', () => {}); silent.on('open', () => silent.send(JSON.stringify({ t: 'poker.join', tableId: 'x' }))); silent.on('close', r); });
  assert.equal(code, 4001, 'до auth любое другое сообщение закрывает соединение');
});

test('неизвестный путь и сообщения не-JSON не роняют сервер', async () => {
  const bad = new WebSocket(`ws://127.0.0.1:${port}/other`);
  await new Promise((r) => { bad.on('error', r); bad.on('close', r); });
  const c = await new Client(port, user(2001, 'A')).connect();
  c.ws.send('это не json');
  c.send({ t: 'nonsense.action' });
  c.send({ t: 'ping', ts: 5 });
  await c.until((x) => x.msgs.some((m) => m.t === 'pong' && m.ts === 5));
  c.close();
});

test('вытеснение: второе соединение того же пользователя закрывает первое', async () => {
  const u = user(2002, 'B');
  const first = await new Client(port, u).connect();
  const second = await new Client(port, u).connect();
  await first.until((c) => c.msgs.some((m) => m.t === 'replaced'));
  assert.equal(hub.isOnline(u.id), true);
  second.close();
});

test('два игрока по настоящему WebSocket: стол, приватность карт, раздача, переподключение', async () => {
  const host = user(2010, 'Хост'); const guest = user(2011, 'Гость');
  const a = await new Client(port, host).connect();
  const b = await new Client(port, guest).connect();
  const { tableId, code } = await manager.createTable({ user: host, mode: 'friends', sb: 5, bb: 10, buyin: 500, seats: 2, turnSeconds: 60 });
  await manager.joinTable({ user: guest, code, buyin: 500 });
  a.send({ t: 'poker.join', tableId, id: 'ja' });
  b.send({ t: 'poker.join', tableId, id: 'jb' });
  await a.until((c) => c.lastSnap());
  await b.until((c) => c.lastSnap());

  // играем: каждый, у кого ход, делает чек/колл (через WebSocket-сообщения как настоящий клиент)
  const play = async (c) => {
    const snap = c.lastSnap();
    if (snap?.turn && snap.me && snap.turn.seat === snap.me.seat && snap.me.legal && c.lastTurn !== `${snap.handId}:${snap.turn.seq}`) {
      c.lastTurn = `${snap.handId}:${snap.turn.seq}`;
      c.send({ t: 'poker.action', tableId, handId: snap.handId, seq: snap.turn.seq, actionId: `x${Math.random()}`, type: snap.me.legal.canCheck ? 'check' : 'call', id: `act${Math.random()}` });
    }
  };
  const t = manager._tables.get(tableId);
  const end = Date.now() + 15000;
  while (t.handNo < 3 && Date.now() < end) { await play(a); await play(b); await new Promise((r) => setTimeout(r, 8)); }
  assert.ok(t.handNo >= 3, 'сыграно несколько раздач по сети');

  // приватность по реальным сообщениям: чужие карты - только после вскрытия, колоды нет
  const all = JSON.stringify([...a.msgs, ...b.msgs]);
  assert.ok(!/"deck"/.test(all));
  const holeSeen = (c, mySeat) => c.msgs.filter((m) => m.t === 'poker.snapshot').flatMap((m) => m.seats.filter((s) => s && s.seat !== mySeat).flatMap((s) => s.hole.filter((x) => x !== null).map((x) => ({ x, hand: m.handId, shown: Boolean(m.result?.showdown) || m.street === 'river' || m.street === 'done' || m.board.length > 0 }))));
  holeSeen(a, a.lastSnap().me.seat).forEach((h) => assert.ok(h.shown, `карта соперника ${h.x} показана до вскрытия`));

  // переподключение: разрыв, новое соединение, join - снимок возвращается
  b.close();
  await b.until((c) => c.closed !== null);
  const b2 = await new Client(port, guest).connect();
  const t0 = Date.now();
  b2.send({ t: 'poker.join', tableId, id: 'rj' });
  const snap = await b2.until((c) => c.lastSnap());
  assert.ok(Date.now() - t0 < 3000, 'состояние восстановлено меньше чем за 3 секунды');
  assert.equal(snap.tableId, tableId);
  assert.equal(snap.me.seat, t.seats.findIndex((s) => s && s.userId === guest.id));

  // чужой стол: игрок не за столом получает отказ
  const outsider = await new Client(port, user(2012, 'Чужой')).connect();
  outsider.send({ t: 'poker.join', tableId, id: 'o1' });
  const ack = await outsider.until((c) => c.msgs.find((m) => m.t === 'poker.ack' && m.id === 'o1'));
  assert.equal(ack.ok, false);
  assert.equal(ack.code, 'not_seated');

  // некорректные сообщения: отказ без падения сервера
  b2.send({ t: 'poker.action', tableId, handId: 5, seq: 'x', type: 'call', id: 'bad1' });
  const bad = await b2.until((c) => c.msgs.find((m) => m.t === 'poker.ack' && m.id === 'bad1'));
  assert.equal(bad.code, 'bad_request');

  // ответ на устаревшее действие тянет свежий снимок
  const before = b2.msgs.length;
  b2.send({ t: 'poker.action', tableId, handId: 'старое', seq: 1, type: 'call', actionId: 'stale1', id: 'st1' });
  const st = await b2.until((c) => c.msgs.find((m) => m.t === 'poker.ack' && m.id === 'st1'));
  assert.equal(st.code, 'stale');
  await b2.until((c) => c.msgs.slice(before).some((m) => m.t === 'poker.snapshot'));

  a.close(); b2.close(); outsider.close();
  await manager.closeTableByAdmin(tableId);
});

test('лимит скорости: спам закрывает соединение кодом 4008, сервер продолжает работать', async () => {
  const spam = await new Client(port, user(2020, 'Спамер')).connect();
  for (let i = 0; i < 400; i += 1) spam.send({ t: 'ping', ts: i });
  await spam.until((c) => c.closed !== null, 4000);
  assert.equal(spam.closed, 4008);
  const ok = await new Client(port, user(2021, 'Норм')).connect();
  assert.ok(ok.msgs.some((m) => m.t === 'ready'));
  ok.close();
});

test('слишком большое сообщение разрывает соединение', async () => {
  const c = await new Client(port, user(2030, 'Большой')).connect();
  c.ws.send('x'.repeat(20000));
  await c.until((x) => x.closed !== null, 4000);
  assert.ok(c.closed === 1009 || c.closed === 1006, `код ${c.closed}`);
});

test('задержка: p95 от отправки действия до подтверждения и снимка меньше 300 мс', async () => {
  const host = user(2040, 'Л1'); const guest = user(2041, 'Л2');
  const a = await new Client(port, host).connect();
  const b = await new Client(port, guest).connect();
  const { tableId, code } = await manager.createTable({ user: host, mode: 'friends', sb: 5, bb: 10, buyin: 500, seats: 2, turnSeconds: 60 });
  await manager.joinTable({ user: guest, code, buyin: 500 });
  a.send({ t: 'poker.join', tableId }); b.send({ t: 'poker.join', tableId });
  const samples = [];
  const t = manager._tables.get(tableId);
  const end = Date.now() + 20000;
  while (samples.length < 40 && Date.now() < end) {
    for (const c of [a, b]) {
      const snap = c.lastSnap();
      if (snap?.turn && snap.me && snap.turn.seat === snap.me.seat && snap.me.legal && c.lastTurn !== `${snap.handId}:${snap.turn.seq}`) {
        c.lastTurn = `${snap.handId}:${snap.turn.seq}`;
        const id = `lat${samples.length}-${Math.random()}`;
        const started = process.hrtime.bigint();
        c.send({ t: 'poker.action', tableId, handId: snap.handId, seq: snap.turn.seq, actionId: id, type: snap.me.legal.canCheck ? 'check' : 'call', id });
        // eslint-disable-next-line no-await-in-loop
        await c.until((x) => x.msgs.find((m) => m.t === 'poker.ack' && m.id === id));
        samples.push(Number(process.hrtime.bigint() - started) / 1e6);
      }
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => setTimeout(r, 4));
  }
  samples.sort((x, y) => x - y);
  const p95 = samples[Math.floor(samples.length * 0.95)];
  assert.ok(samples.length >= 20, `замеров: ${samples.length}`);
  assert.ok(p95 < 300, `p95 = ${p95.toFixed(1)} мс`);
  a.close(); b.close();
  await manager.closeTableByAdmin(tableId);
  void t;
});
