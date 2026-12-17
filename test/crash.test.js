const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const os = require('os');
const engine = require('../src/web/crash/engine');

test('множитель и обратная функция согласованы', () => {
  assert.equal(engine.multiplierX100At(0), 100);
  assert.equal(engine.multiplierX100At(-5), 100);
  [110, 150, 200, 1000, 50000].forEach((x) => {
    const t = engine.timeAtX100(x);
    assert.ok(engine.multiplierX100At(t) >= x, `в момент t множитель достиг ${x}`);
    assert.ok(engine.multiplierX100At(t - 2) < x, `за 2 мс до - ещё нет (${x})`);
  });
  assert.ok(Math.abs(engine.multiplierX100At(5775) - 200) <= 2); // x2 примерно за 5.8 с
});

test('точка вылета: границы', () => {
  assert.equal(engine.crashPointFromUnit(0), 100); // 0.97 -> floor до 1.00 (min)
  assert.equal(engine.crashPointFromUnit(0.5), 194);
  assert.equal(engine.crashPointFromUnit(0.999999999), engine.MAX_X100);
  assert.ok(engine.crashPointFromUnit(0.03) >= 100);
});

test('возврат ставки при плане "забрать на x" около 97% (Monte Carlo)', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  for (const target of [150, 200, 500]) {
    let returned = 0;
    const n = 400000;
    for (let i = 0; i < n; i += 1) {
      const crash = engine.crashPointFromUnit(rnd());
      if (crash > target) returned += target / 100; // ставка = 1
    }
    const rtp = returned / n;
    assert.ok(rtp > 0.94 && rtp < 1.0, `RTP при x${target / 100}: ${rtp}`);
  }
});

test('resolveAt: вылет, авто-вывод, авто выше точки вылета не срабатывает', () => {
  const start = 1000;
  const crashX = 300;
  const tCrash = engine.timeAtX100(crashX);
  assert.deepEqual(engine.resolveAt({ crashX100: crashX, autoX100: null }, start, start + tCrash - 1), { state: 'running' });
  assert.deepEqual(engine.resolveAt({ crashX100: crashX, autoX100: null }, start, start + tCrash), { state: 'crashed' });
  const tAuto = engine.timeAtX100(200);
  assert.deepEqual(engine.resolveAt({ crashX100: crashX, autoX100: 200 }, start, start + tAuto - 1), { state: 'running' });
  assert.deepEqual(engine.resolveAt({ crashX100: crashX, autoX100: 200 }, start, start + tAuto), { state: 'cashed', x100: 200 });
  assert.deepEqual(engine.resolveAt({ crashX100: crashX, autoX100: 400 }, start, start + tCrash + 5), { state: 'crashed' });
  assert.deepEqual(engine.resolveAt({ crashX100: crashX, autoX100: 300 }, start, start + tCrash), { state: 'crashed' }); // ровно в точке - вылет
});

test('manualCashAt: до старта нельзя, после точки вылета - проигрыш', () => {
  assert.equal(engine.manualCashAt(300, 5000, 4000).reason, 'not_started');
  const t = engine.timeAtX100(300);
  assert.equal(engine.manualCashAt(300, 0, t - 5).ok, true);
  assert.equal(engine.manualCashAt(300, 0, t).ok, false);
});

test('обязательство SHA-256 проверяется после раунда', () => {
  const salt = engine.newSalt();
  const c = engine.commitment(250, salt);
  assert.equal(c, engine.commitment(250, salt));
  assert.notEqual(c, engine.commitment(251, salt));
});

test('payoutFor округляет вниз', () => assert.equal(engine.payoutFor(15, 133), 19));

/* ---- роутер: деньги, идемпотентность, фоновое закрытие ---- */
process.env.DB_PATH = path.join(os.tmpdir(), `crash-${process.pid}.db`);
const { getDb } = require('../src/utils/db');
const economy = require('../src/utils/economyStore');
const { createCrashRouter, settle } = require('../src/web/routes/crash');

function call(router, method, url, body, userId = 1) {
  return new Promise((resolve) => {
    const req = { method, url, body, headers: {}, auth: { user: { id: userId }, isAdmin: true }, ip: '1.1.1.1', query: {} };
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { resolve({ status: this.statusCode, body: d }); }, setHeader() {}, getHeader() {} };
    router.handle(req, res, () => resolve({ status: 404, body: null }));
  });
}

test('ставка списывается, ручной вывод платит, повторный вывод не платит дважды', async () => {
  const router = createCrashRouter();
  economy.setBalance(1, 1000);
  let r = await call(router, 'POST', '/start', { bet: 100 });
  assert.equal(r.status, 200);
  assert.equal(r.body.balance, 900);
  assert.ok(r.body.round && r.body.round.crashX100 === undefined, 'точка вылета скрыта');
  const id = r.body.round.id;
  // подменяем скрытые параметры: вылет далеко, старт уже начался
  getDb().prepare('UPDATE crash_rounds SET crash_x100 = 100000, start_at = ? WHERE id = ?').run(Date.now() - 5000, id);
  r = await call(router, 'POST', '/cashout', { id });
  assert.equal(r.body.result.status, 'cashed');
  const x = r.body.result.cashedX100;
  assert.ok(x >= 175 && x <= 190, `x100=${x}`);
  const after = economy.getBalance(1);
  assert.equal(after, 900 + Math.floor((100 * x) / 100));
  r = await call(router, 'POST', '/cashout', { id });
  assert.equal(economy.getBalance(1), after, 'второй вывод ничего не добавил');
});

test('вылет раньше нажатия: ставка сгорает, выплаты нет', async () => {
  const router = createCrashRouter();
  economy.setBalance(2, 500);
  let r = await call(router, 'POST', '/start', { bet: 50 }, 2);
  const id = r.body.round.id;
  getDb().prepare('UPDATE crash_rounds SET crash_x100 = 120, start_at = ? WHERE id = ?').run(Date.now() - 4000, id);
  r = await call(router, 'POST', '/cashout', { id }, 2);
  assert.equal(r.body.result.status, 'crashed');
  assert.equal(r.body.result.crashX100, 120);
  assert.equal(economy.getBalance(2), 450);
});

test('авто-вывод закрывается сервером без участия игрока', async () => {
  const router = createCrashRouter();
  economy.setBalance(3, 1000);
  let r = await call(router, 'POST', '/start', { bet: 100, auto: 1.5 }, 3);
  const id = r.body.round.id;
  getDb().prepare('UPDATE crash_rounds SET crash_x100 = 900, start_at = ?, end_at = ? WHERE id = ?').run(Date.now() - 10000, Date.now() - 5000, id);
  settle(id);
  assert.equal(economy.getBalance(3), 900 + 150);
  r = await call(router, 'GET', '/state', undefined, 3);
  assert.equal(r.body.round, null);
  assert.equal(r.body.last.status, 'cashed');
});

test('валидация: ставка, авто, нехватка средств, второй раунд подряд', async () => {
  const router = createCrashRouter();
  economy.setBalance(4, 100);
  assert.equal((await call(router, 'POST', '/start', { bet: 5 }, 4)).status, 400);
  assert.equal((await call(router, 'POST', '/start', { bet: 10.5 }, 4)).status, 400);
  assert.equal((await call(router, 'POST', '/start', { bet: 20, auto: 1.0 }, 4)).status, 400);
  assert.equal((await call(router, 'POST', '/start', { bet: 20, auto: 9999 }, 4)).status, 400);
  assert.equal((await call(router, 'POST', '/start', { bet: 500 }, 4)).status, 402);
  assert.equal(economy.getBalance(4), 100, 'неудачные запросы не списывают');
  assert.equal((await call(router, 'POST', '/start', { bet: 20 }, 4)).status, 200);
  assert.equal((await call(router, 'POST', '/start', { bet: 20 }, 4)).status, 409);
});

test('чужой раунд нельзя забрать', async () => {
  const router = createCrashRouter();
  economy.setBalance(5, 100);
  const r = await call(router, 'POST', '/start', { bet: 20 }, 5);
  const other = await call(router, 'POST', '/cashout', { id: r.body.round.id }, 6);
  assert.equal(other.status, 404);
});
