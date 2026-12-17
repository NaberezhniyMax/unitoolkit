process.env.DB_PATH = require('path').join(require('os').tmpdir(), `premtest-${process.pid}.db`);
process.env.ADMIN_ID = '999';
const test = require('node:test');
const assert = require('node:assert');

const { getDb } = require('../src/utils/db');
const { trackUser } = require('../src/utils/userStore');
const limits = require('../src/utils/limitsStore');
const { premiumInfo, tierOf } = require('../src/utils/premium');
const { applyPayment, checkPreCheckout } = require('../src/web/payments');
const economy = require('../src/utils/economyStore');

const DAY = 86400000;
const user = (id) => trackUser({ id, first_name: `u${id}` });

test.beforeEach(() => { limits.resetCache(); getDb().prepare("DELETE FROM kv WHERE key='limits'").run(); });

test('лимиты: значения из .env, переопределение из админки, сброс', () => {
  process.env.WEBAPP_MAX_UPLOAD_MB = '80';
  assert.strictEqual(limits.getLimit('maxUploadMb'), 80);
  limits.setLimits({ maxUploadMb: 120, premiumMaxUploadMb: 600 });
  assert.strictEqual(limits.uploadLimitMb('default'), 120);
  assert.strictEqual(limits.uploadLimitMb('premium'), 600);
  assert.strictEqual(limits.maxPossibleUploadMb(), 600);
  limits.resetCache(); // значения переживают перезапуск
  assert.strictEqual(limits.getLimit('maxUploadMb'), 120);
  limits.setLimits({ maxUploadMb: null });
  assert.strictEqual(limits.getLimit('maxUploadMb'), 80);
  delete process.env.WEBAPP_MAX_UPLOAD_MB;
});

test('лимиты: недопустимые значения отклоняются, Premium не бывает меньше обычного', () => {
  assert.throws(() => limits.setLimits({ maxUploadMb: 0 }), /от 1 до/);
  assert.throws(() => limits.setLimits({ maxUploadMb: 1.5 }), /целое/);
  assert.throws(() => limits.setLimits({ nope: 5 }), /Неизвестный/);
  limits.setLimits({ maxUploadMb: 300, premiumMaxUploadMb: 100 });
  assert.strictEqual(limits.uploadLimitMb('premium'), 300);
});

test('подписка Stars: активация, продление, идемпотентность', () => {
  user(1);
  const now = Date.now();
  const first = { telegram_payment_charge_id: 'c1', total_amount: 150, currency: 'XTR', invoice_payload: 'premium', is_recurring: true, is_first_recurring: true, subscription_expiration_date: Math.floor((now + 30 * DAY) / 1000) };
  assert.match(applyPayment(1, first, now).text, /Premium активирован/);
  assert.strictEqual(tierOf(1), 'premium');
  assert.strictEqual(applyPayment(1, first, now), null, 'повторная доставка не должна начислять');
  const until1 = premiumInfo(1).until;

  const renewal = { ...first, telegram_payment_charge_id: 'c2', is_first_recurring: false, subscription_expiration_date: Math.floor((now + 60 * DAY) / 1000) };
  assert.match(applyPayment(1, renewal, now).text, /продлён/);
  assert.ok(premiumInfo(1).until > until1);
});

test('истёкшая подписка возвращает обычный тариф; ручная роль не зависит от срока', () => {
  user(2); user(3);
  getDb().prepare('UPDATE users SET premium_until = ? WHERE id = 2').run(Date.now() - 1000);
  assert.strictEqual(tierOf(2), 'default');
  getDb().prepare("UPDATE users SET role_override = 'premium' WHERE id = 3").run();
  assert.strictEqual(tierOf(3), 'premium');
  assert.strictEqual(tierOf(999), 'premium'); // администратор
});

test('донат записывается как donate и не даёт Premium', () => {
  user(4);
  const msg = applyPayment(4, { telegram_payment_charge_id: 'd1', total_amount: 50, currency: 'XTR', invoice_payload: 'donate' });
  assert.match(msg.text, /Спасибо/);
  assert.strictEqual(tierOf(4), 'default');
  assert.strictEqual(getDb().prepare("SELECT kind FROM payments WHERE charge_id='d1'").get().kind, 'donate');
});

test('pre_checkout: чужая валюта, неверная цена, неизвестный товар, неверная сумма доната', () => {
  assert.ok(checkPreCheckout({ currency: 'USD', invoice_payload: 'premium', total_amount: 150 }));
  assert.ok(checkPreCheckout({ currency: 'XTR', invoice_payload: 'premium', total_amount: 1 }));
  assert.strictEqual(checkPreCheckout({ currency: 'XTR', invoice_payload: 'premium', total_amount: 150 }), null);
  assert.ok(checkPreCheckout({ currency: 'XTR', invoice_payload: 'x', total_amount: 5 }));
  assert.ok(checkPreCheckout({ currency: 'XTR', invoice_payload: 'donate', total_amount: 0 }));
  assert.strictEqual(checkPreCheckout({ currency: 'XTR', invoice_payload: 'donate', total_amount: 75 }), null);
});

test('экономика: Premium получает больше за тот же период', () => {
  limits.setLimits({ accrualAmount: 500, accrualIntervalHours: 4, premiumAccrualAmount: 1000, premiumAccrualIntervalHours: 4 });
  const base = { balance: 0, lastAccrual: Date.now() - 4 * 3600 * 1000, lastActivity: Date.now() };
  assert.strictEqual(economy.applyAccrual(base, Date.now(), 'default').balance, 500);
  assert.strictEqual(economy.applyAccrual(base, Date.now(), 'premium').balance, 1000);
  limits.setLimits({ premiumAccrualIntervalHours: 2 });
  assert.strictEqual(economy.applyAccrual({ ...base, lastAccrual: Date.now() - 4 * 3600 * 1000 }, Date.now(), 'premium').balance, 2000);
});
