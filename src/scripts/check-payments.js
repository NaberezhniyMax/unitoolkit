/* Проверка цепочки платежей без Telegram и без вашей базы: временная SQLite, поддельный bot.telegram.
   Запуск: node src/scripts/check-payments.js   (код выхода 0 - всё работает) */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-pay-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ADMIN_ID = '1,2';
process.env.BOT_TOKEN = 'test-token';
process.env.BANK_JAR_URL = 'https://send.monobank.ua/jar/TEST';
process.env.PREMIUM_BANK_PRICE = '100';
process.env.NODE_ENV = 'test';

const express = require('express');
const { getDb, closeDb } = require('../utils/db');
const { trackUser } = require('../utils/userStore');
const { premiumInfo, publicPremium } = require('../utils/premium');
const availability = require('../utils/toolAvailability');
const catalog = require('../web/catalog');
const toolGate = require('../web/toolGate');
const { botActionFor } = require('../web/toolRunners');
const feedbackStore = require('../utils/feedbackStore');
const store = require('../utils/paymentStore');
const flow = require('../utils/paymentFlow');
const { applyPayment } = require('../web/payments');
const { createApiRouter } = require('../web/routes/api');
const { createAdminRouter } = require('../web/routes/admin');

const sent = [];
const blockedIds = new Set();
const telegram = {
  async sendMessage(chatId, text, extra = {}) {
    if (blockedIds.has(String(chatId))) {
      const err = new Error('Forbidden: bot was blocked by the user');
      err.response = { error_code: 403 };
      throw err;
    }
    sent.push({ chatId: String(chatId), text, extra });
    return { message_id: sent.length };
  },
};
const bot = { telegram, botInfo: { username: 'toolkit_test' } };
const callbacks = (m) => (m.extra.reply_markup?.inline_keyboard || []).flat().map((b) => b.callback_data);
const take = () => sent.splice(0, sent.length);

let passed = 0;
async function step(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

(async () => {
  getDb();
  trackUser({ id: 100, username: 'alice', first_name: 'Alice' });
  trackUser({ id: 101, first_name: 'Bob' }); // без username

  await step('Stars: платёж записывается один раз и включает Premium', async () => {
    const payment = {
      invoice_payload: 'premium', total_amount: 150, currency: 'XTR', telegram_payment_charge_id: 'ch-1',
      is_recurring: true, is_first_recurring: true, subscription_expiration_date: Math.floor(Date.now() / 1000) + 30 * 86400,
    };
    const applied = applyPayment(100, payment);
    assert(applied && applied.id && /активирован/.test(applied.text));
    assert.strictEqual(applyPayment(100, payment), null, 'повторная доставка не должна начислять');
    assert.strictEqual(premiumInfo(100).active, true);
    const row = store.getPayment(applied.id);
    assert.strictEqual(row.method, 'stars');
    assert.strictEqual(row.status, 'paid');
  });

  await step('Stars: админам уходит уведомление с кнопкой «Написать»', async () => {
    const row = store.listPayments({ method: 'stars' }).items[0];
    const n = await flow.notifyAdminsNewPayment(telegram, row);
    const msgs = take();
    assert.strictEqual(n, 2);
    assert.deepStrictEqual(msgs.map((m) => m.chatId).sort(), ['1', '2']);
    assert(callbacks(msgs[0]).includes(`admin:pay:msg:${row.id}`));
    assert(!callbacks(msgs[0]).some((c) => c.startsWith('admin:pay:ok:')), 'у Stars нет кнопки «Выдать»');
  });

  let claimId;
  await step('Банка: заявка создаётся с комментарием «Прем для @username», админы уведомлены', async () => {
    const r = await flow.submitBankClaim(telegram, { id: 100, username: 'alice', first_name: 'Alice' }, { amount: 100, currency: 'UAH' });
    assert(r.created);
    assert.strictEqual(r.payment.comment, 'Прем для @alice');
    assert.strictEqual(r.payment.status, 'pending');
    claimId = r.payment.id;
    const msgs = take();
    assert.strictEqual(msgs.length, 2);
    assert(msgs[0].text.includes('Прем для @alice') && msgs[0].text.includes('100 UAH'));
    ['ok', 'no', 'msg', 'view'].forEach((a) => assert(callbacks(msgs[0]).includes(`admin:pay:${a}:${claimId}`), a));
  });

  await step('Банка: повторное нажатие не создаёт дубль и не шлёт второе уведомление', async () => {
    const r = await flow.submitBankClaim(telegram, { id: 100, username: 'alice' }, { amount: 100, currency: 'UAH' });
    assert.strictEqual(r.created, false);
    assert.strictEqual(r.payment.id, claimId);
    assert.strictEqual(take().length, 0);
    assert.strictEqual(store.pendingCount(), 1);
  });

  await step('Банка: без username комментарий строится по ID', async () => {
    assert.strictEqual(flow.bankComment({ id: 101 }), 'Прем для ID 101');
  });

  await step('Выдача: Premium продлевается, пользователь уведомлён, статус approved', async () => {
    const before = premiumInfo(100).until;
    const r = await flow.approveBankPayment(telegram, claimId, 1);
    assert(r.ok && r.delivered);
    assert.strictEqual(r.payment.status, 'approved');
    assert.strictEqual(r.payment.resolvedBy, 1);
    assert(premiumInfo(100).until > before, 'срок должен вырасти (+30 дней к текущему концу)');
    const msgs = take();
    assert.strictEqual(msgs[0].chatId, '100');
    assert(/Premium активирован/.test(msgs[0].text));
  });

  await step('Выдача: второй админ (повторное нажатие) ничего не продлевает', async () => {
    const until = premiumInfo(100).until;
    const again = await flow.approveBankPayment(telegram, claimId, 2);
    assert.strictEqual(again.ok, false);
    assert.strictEqual(again.reason, 'resolved');
    assert.strictEqual(premiumInfo(100).until, until);
    const rej = await flow.rejectBankPayment(telegram, claimId, 2);
    assert.strictEqual(rej.reason, 'resolved', 'уже выданную заявку отклонить нельзя');
    assert.strictEqual(take().length, 0);
  });

  await step('Отклонение: пользователь получает объяснение и кнопку «Ответить» (переписка)', async () => {
    const claim = await flow.submitBankClaim(telegram, { id: 101, first_name: 'Bob' }, { amount: 100, currency: 'UAH' });
    take();
    const r = await flow.rejectBankPayment(telegram, claim.payment.id, 1);
    assert(r.ok && r.delivered);
    assert.strictEqual(r.payment.status, 'rejected');
    assert.strictEqual(premiumInfo(101).active, false);
    const msgs = take();
    const threadId = store.getPayment(claim.payment.id).threadId;
    assert(threadId, 'у платежа должна появиться переписка');
    assert(callbacks(msgs[0]).includes(`settings:feedback:reply:${threadId}`));
    // пользователь отвечает - ответ попадает в ту же переписку и снова «новый» (как отзыв)
    const thread = feedbackStore.addFeedback({ userId: 101, firstName: 'Bob', text: 'Оплатил в 14:05', parentId: threadId });
    assert.strictEqual(thread.id, threadId);
    assert.strictEqual(thread.status, 'new');
    assert.strictEqual(thread.messages.length, 2);
  });

  await step('Сообщение админа: первое создаёт переписку, следующие дописываются в неё', async () => {
    const stars = store.listPayments({ method: 'stars' }).items[0];
    const id1 = await flow.messageUser(telegram, stars, 'Спасибо за Premium!');
    take();
    const id2 = await flow.messageUser(telegram, store.getPayment(stars.id), 'Если что - пишите');
    assert.strictEqual(id1, id2);
    assert.strictEqual(feedbackStore.getFeedbackById(id1).messages.length, 2);
  });

  await step('Сообщение заблокировавшему бота: ничего не сохраняется, пользователь помечается', async () => {
    trackUser({ id: 102, username: 'carol', first_name: 'Carol' });
    const claim = store.createBankClaim({ userId: 102, amount: 100, currency: 'UAH', comment: 'Прем для @carol' }).payment;
    const feedbackBefore = feedbackStore.getFeedbackCount();
    blockedIds.add('102');
    await assert.rejects(() => flow.messageUser(telegram, claim, 'Привет'));
    assert.strictEqual(feedbackStore.getFeedbackCount(), feedbackBefore, 'недоставленная переписка не должна остаться');
    assert.strictEqual(store.getPayment(claim.id).threadId, null);
    assert.strictEqual(getDb().prepare('SELECT blocked_bot FROM users WHERE id = 102').get().blocked_bot, 1);
    blockedIds.delete('102');
  });

  await step('Выдача пользователю, которого нет в базе, отклоняется без побочных эффектов', async () => {
    const claim = store.createBankClaim({ userId: 999, amount: 100, currency: 'UAH', comment: 'Прем для ID 999' }).payment;
    const r = await flow.approveBankPayment(telegram, claim.id, 1);
    assert.strictEqual(r.reason, 'no_user');
    assert.strictEqual(store.getPayment(claim.id).status, 'pending');
  });

  await step('Лимит заявок: не более 5 за сутки на пользователя', async () => {
    trackUser({ id: 103, username: 'dave', first_name: 'Dave' });
    const now = Date.now();
    for (let i = 0; i < store.MAX_CLAIMS_PER_DAY; i += 1) {
      const c = store.createBankClaim({ userId: 103, amount: 100, currency: 'UAH', comment: 'x' }, now).payment;
      store.resolveBankPayment(c.id, 'rejected', 1);
    }
    assert.strictEqual(store.createBankClaim({ userId: 103, amount: 100, currency: 'UAH', comment: 'x' }, now).tooMany, true);
  });

  // ---- HTTP: те же сценарии через реальные маршруты Express ----
  const app = express();
  app.use(express.json());
  const as = (id, username, isAdmin) => (req, res, next) => { req.auth = { user: { id, username, first_name: 'T' }, isAdmin }; next(); };
  app.use('/user', as(104, 'erin', false), createApiRouter(bot));
  app.use('/admin', as(1, 'boss', true), createAdminRouter(bot));
  app.use('/nonadmin', as(104, 'erin', false), createAdminRouter(bot));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, url, body) => new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(base + url, { method, headers: { 'Content-Type': 'application/json' } }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: raw ? JSON.parse(raw) : null }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
  trackUser({ id: 104, username: 'erin', first_name: 'Erin' });

  await step('API: /premium отдаёт данные банки (ссылка, сумма, комментарий)', async () => {
    const r = await call('GET', '/user/premium');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.bank.url, 'https://send.monobank.ua/jar/TEST');
    assert.strictEqual(r.body.bank.amount, 100);
    assert.strictEqual(r.body.bank.currency, 'UAH');
    assert.strictEqual(r.body.bank.comment, 'Прем для @erin');
    assert.strictEqual(r.body.bank.pending, null);
  });

  let apiClaim;
  await step('API: «Я оплатил(а)» создаёт заявку, /premium показывает её как ожидающую', async () => {
    take();
    const r = await call('POST', '/user/premium/bank/claim');
    assert.strictEqual(r.status, 200);
    assert(r.body.created);
    apiClaim = r.body.id;
    assert.strictEqual(take().length, 2, 'оба админа уведомлены');
    const info = await call('GET', '/user/premium');
    assert.strictEqual(info.body.bank.pending.id, apiClaim);
  });

  await step('API админки: обычный пользователь не видит оплаты (403)', async () => {
    assert.strictEqual((await call('GET', '/nonadmin/payments')).status, 403);
    assert.strictEqual((await call('POST', `/nonadmin/payments/${apiClaim}/approve`)).status, 403);
  });

  await step('API админки: список, выдача, повторная выдача (409), сообщение', async () => {
    const list = await call('GET', '/admin/payments?status=pending');
    assert(list.body.items.some((p) => p.id === apiClaim));
    assert(list.body.pending >= 1);

    const ok = await call('POST', `/admin/payments/${apiClaim}/approve`);
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.body.status, 'approved');
    assert.strictEqual(premiumInfo(104).active, true);
    assert.strictEqual((await call('POST', `/admin/payments/${apiClaim}/approve`)).status, 409);

    const msg = await call('POST', `/admin/payments/${apiClaim}/message`, { text: 'Всё выдано, приятного пользования' });
    assert.strictEqual(msg.status, 200);
    assert(msg.body.threadId);
    assert.strictEqual((await call('POST', `/admin/payments/${apiClaim}/message`, { text: '   ' })).status, 400);
    assert.strictEqual((await call('GET', '/admin/payments/999999')).status, 404);

    const audit = await call('GET', '/admin/audit');
    const actions = audit.body.items.map((a) => a.action);
    assert(actions.includes('payment.approve') && actions.includes('payment.message'));
  });

  // ---- Выдача Premium из админки: до даты / бессрочно / снять (и админу себе) ----
  const DAY = 86400000;
  const patch = (id, premium) => call('PATCH', `/admin/users/${id}`, { premium });

  await step('Premium до даты: срок хранится отдельно, оплаченная подписка не меняется', async () => {
    const subBefore = getDb().prepare('SELECT premium_until FROM users WHERE id = 104').get().premium_until;
    assert(subBefore > Date.now(), 'у 104 есть оплаченная подписка из шага с банкой');
    const until = Date.now() + 10 * DAY;
    const r = await patch(104, { mode: 'until', until });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.premiumGrantUntil, until);
    assert.strictEqual(r.body.premiumForever, false);
    assert.strictEqual(getDb().prepare('SELECT premium_until FROM users WHERE id = 104').get().premium_until, subBefore);
  });

  await step('Premium бессрочно, затем снятие выдачи (подписка остаётся)', async () => {
    const forever = await patch(104, { mode: 'forever' });
    assert.strictEqual(forever.body.premiumForever, true);
    assert.strictEqual(forever.body.premiumGrantUntil, null);
    const none = await patch(104, { mode: 'none' });
    assert.strictEqual(none.body.premiumForever, false);
    assert.strictEqual(none.body.premiumGrantUntil, null);
    assert.strictEqual(premiumInfo(104).subscription, true, 'оплаченная подписка не снимается');
  });

  await step('Premium: некорректные значения отклоняются', async () => {
    assert.strictEqual((await patch(104, { mode: 'until', until: Date.now() - DAY })).status, 400);
    assert.strictEqual((await patch(104, { mode: 'until', until: Date.now() + 4000 * DAY })).status, 400);
    assert.strictEqual((await patch(104, { mode: 'until' })).status, 400);
    assert.strictEqual((await patch(104, { mode: 'lifetime' })).status, 400);
    assert.strictEqual((await call('PATCH', '/nonadmin/users/104', { premium: { mode: 'forever' } })).status, 403);
  });

  await step('Администратор может выдать Premium себе; роль admin при этом не меняется', async () => {
    trackUser({ id: 1, username: 'boss', first_name: 'Boss' });
    assert.strictEqual(premiumInfo(1).active, false);
    const r = await patch(1, { mode: 'forever' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.isAdmin, true);
    assert.strictEqual(r.body.role, 'admin');
    assert.strictEqual(premiumInfo(1).forever, true);
    const legacy = await call('PATCH', '/admin/users/1', { role: 'default' });
    assert.strictEqual(legacy.status, 400, 'старое поле role для админа по-прежнему закрыто');
    assert.strictEqual((await patch(1, { mode: 'none' })).status, 200);
    assert.strictEqual(premiumInfo(1).active, false);
  });

  await step('Выдача до даты истекает сама, публичный вид: бессрочно / вручную', async () => {
    trackUser({ id: 110, username: 'frank', first_name: 'Frank' });
    await patch(110, { mode: 'until', until: Date.now() + 5 * DAY });
    const shown = publicPremium(premiumInfo(110));
    assert(shown.active && shown.manual && !shown.forever && shown.until > Date.now());
    getDb().prepare('UPDATE users SET premium_grant_until = ? WHERE id = 110').run(Date.now() - 1000);
    assert.strictEqual(premiumInfo(110).active, false, 'после даты Premium выключается без участия админа');
    await patch(110, { mode: 'forever' });
    const eternal = publicPremium(premiumInfo(110));
    assert(eternal.forever && eternal.until === null && eternal.manual);
  });

  // ---- Доступность отдельных функций ----
  await step('Доступность: функцию можно отключить отдельно от раздела', async () => {
    const list = await call('GET', '/admin/availability');
    const utilities = list.body.find((s) => s.id === 'utilities');
    assert(utilities.tools.some((t) => t.id === 'qr' && t.enabled === true));

    assert.strictEqual((await call('PUT', '/admin/availability/tool/qr', { enabled: false })).status, 200);
    const qr = catalog.loadCatalog().byId.get('qr');
    assert.strictEqual(catalog.isToolEnabled(qr), false);
    assert.strictEqual(availability.isSectionEnabled('utilities'), true, 'раздел не затронут');
    assert(catalog.disabledToolIds().includes('qr'));
    assert(!catalog.disabledToolIds().includes('bar'), 'соседние функции не затронуты');

    const after = await call('GET', '/admin/availability');
    assert.strictEqual(after.body.find((s) => s.id === 'utilities').tools.find((t) => t.id === 'qr').enabled, false);
  });

  await step('Доступность: бот блокирует кнопку и слэш-ключ отключённой функции, соседей не трогает', async () => {
    const action = botActionFor('qr');
    assert.strictEqual(toolGate.disabledToolForAction(action)?.id, 'qr');
    assert.strictEqual(toolGate.disabledToolForAction(`${action}:preset:x`)?.id, 'qr');
    assert.strictEqual(toolGate.disabledToolForAction(botActionFor('bar')), null);
    assert.strictEqual(toolGate.disabledToolForKey(action.split(':').pop())?.id, 'qr');
    assert((await call('PUT', '/admin/availability/tool/qr', { enabled: true })).status === 200);
    assert.strictEqual(toolGate.disabledToolForAction(action), null);
  });

  await step('Доступность: отключённый раздел перекрывает включённую функцию; ошибки ввода', async () => {
    availability.setSectionEnabled('utilities', false);
    assert.strictEqual(catalog.isToolEnabled(catalog.loadCatalog().byId.get('qr')), false);
    availability.setSectionEnabled('utilities', true);
    assert.strictEqual((await call('PUT', '/admin/availability/tool/nope', { enabled: false })).status, 404);
    assert.strictEqual((await call('PUT', '/admin/availability/tool/qr', { enabled: 'no' })).status, 400);
    assert.strictEqual((await call('PUT', '/nonadmin/availability/tool/qr', { enabled: false })).status, 403);
  });

  server.close();
  closeDb();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\nВсе проверки пройдены: ${passed}`);
})().catch((err) => {
  console.error('\nПРОВЕРКА НЕ ПРОЙДЕНА:', err);
  process.exit(1);
});
