const test = require('node:test');
const assert = require('node:assert/strict');
const { useTempDb, addUser } = require('./dbHelpers');

useTempDb('billing');
const { getDb } = require('../src/utils/db');
const economy = require('../src/utils/economyStore');
const billing = require('../src/utils/fakechatBilling');

const FREE = 1001;
const PREMIUM = 1002;
const db = getDb();
addUser(db, FREE);
addUser(db, PREMIUM, { premium: true });

test('обычный пользователь: первая генерация бесплатна, вторая стоит 5000', () => {
  const first = billing.reserve(FREE);
  assert.equal(first.ok, true);
  assert.equal(first.charge.kind, 'free');

  const q = billing.quote(FREE);
  assert.equal(q.free, false);
  assert.equal(q.price, 5000);

  const poor = billing.reserve(FREE); // на балансе только стартовые 1000
  assert.equal(poor.ok, false);
  assert.equal(poor.reason, 'no_funds');

  economy.setBalance(FREE, 6000);
  const paid = billing.reserve(FREE);
  assert.equal(paid.ok, true);
  assert.equal(paid.charge.amount, 5000);
  assert.equal(economy.getBalance(FREE), 1000);
});

test('возврат: платная генерация возвращает монеты, бесплатная - попытку', () => {
  economy.setBalance(FREE, 6000);
  const paid = billing.reserve(FREE);
  billing.refund(FREE, paid.charge);
  assert.equal(economy.getBalance(FREE), 6000);

  const freshUser = 1003;
  addUser(db, freshUser);
  const free = billing.reserve(freshUser);
  billing.refund(freshUser, free.charge);
  assert.equal(billing.quote(freshUser).free, true);
});

test('Premium: 3 бесплатных в неделю, дальше скидка 80% (1000)', () => {
  for (let i = 0; i < 3; i += 1) assert.equal(billing.reserve(PREMIUM).charge.kind, 'free');
  const q = billing.quote(PREMIUM);
  assert.equal(q.free, false);
  assert.equal(q.price, 1000);
  assert.ok(q.resetAt > Date.now());
});

test('Premium: через неделю бесплатные обновляются', () => {
  const week = billing.WEEK_MS;
  const later = Date.now() + week + 1000;
  assert.equal(billing.quote(PREMIUM, later).freeLeft, 3);
});
