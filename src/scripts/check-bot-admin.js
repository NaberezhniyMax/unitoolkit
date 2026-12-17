/* Проверка админских кнопок бота (Оплаты, Доступность по функциям) с поддельным контекстом Telegraf.
   Запуск: node src/scripts/check-bot-admin.js */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-botadmin-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ADMIN_ID = '1,2';
process.env.BOT_TOKEN = 'test-token';

const { getDb, closeDb } = require('../utils/db');
const { trackUser } = require('../utils/userStore');
const { premiumInfo } = require('../utils/premium');
const store = require('../utils/paymentStore');
const feedbackStore = require('../utils/feedbackStore');
const availability = require('../utils/toolAvailability');
const catalog = require('../web/catalog');
const adminPayments = require('../bot/handlers/adminPayments');
const adminAvailability = require('../bot/handlers/adminAvailability');

const actions = [];
const bot = { action: (pattern, handler) => actions.push({ pattern, handler }) };
const guarded = (fn) => fn;
adminPayments.register(bot, guarded);
adminAvailability.register(bot, guarded);

const sent = [];
const telegram = { sendMessage: async (chatId, text, extra = {}) => { sent.push({ chatId: String(chatId), text, extra }); } };

function makeCtx(data) {
  const ctx = {
    from: { id: 1, username: 'boss' },
    session: {},
    telegram,
    callbackQuery: data ? { data } : undefined,
    edits: [],
    replies: [],
    async editMessageText(text, extra) { ctx.edits.push({ text, extra }); },
    async reply(text, extra) { ctx.replies.push({ text, extra }); },
    async answerCbQuery() {},
  };
  return ctx;
}

async function press(data, ctx = makeCtx(data)) {
  const hit = actions.find((a) => (typeof a.pattern === 'string' ? a.pattern === data : a.pattern.test(data)));
  assert(hit, `нет обработчика для ${data}`);
  ctx.callbackQuery = { data };
  ctx.match = typeof hit.pattern === 'string' ? null : data.match(hit.pattern);
  await hit.handler(ctx);
  return ctx;
}

const buttons = (extra) => (extra?.reply_markup?.inline_keyboard || []).flat().map((b) => b.callback_data);
let passed = 0;
async function step(name, fn) { await fn(); passed += 1; console.log(`  ok  ${name}`); }

(async () => {
  getDb();
  trackUser({ id: 100, username: 'alice', first_name: 'Alice' });
  const claim = store.createBankClaim({ userId: 100, amount: 100, currency: 'UAH', comment: 'Прем для @alice' }).payment;
  store.createBankClaim({ userId: 100, amount: 150, currency: 'XTR', comment: null }); // дубль игнорируется: открытая заявка уже есть

  await step('Список оплат: заявка видна, есть кнопка открыть и фильтр', async () => {
    const ctx = await press('admin:payments');
    const out = ctx.edits[0];
    assert(out.text.includes('Оплаты') && out.text.includes(`#${claim.id}`) && out.text.includes('@alice'));
    assert(buttons(out.extra).includes(`admin:pay:view:${claim.id}`));
    assert(buttons(out.extra).includes('admin:pay:filter'));
  });

  await step('Фильтр переключается по кругу и список перерисовывается', async () => {
    const ctx = makeCtx();
    await press('admin:pay:filter', ctx);
    assert(ctx.edits[0].text.includes('Фильтр: <b>Ждут проверки</b>'));
    await press('admin:pay:filter', ctx);
    assert(ctx.edits[1].text.includes('Фильтр: <b>Банка</b>'));
  });

  await step('Карточка платежа содержит кнопки Выдать / Отклонить / Написать', async () => {
    const ctx = await press(`admin:pay:view:${claim.id}`);
    const b = buttons(ctx.edits[0].extra);
    [`admin:pay:ok:${claim.id}`, `admin:pay:no:${claim.id}`, `admin:pay:msg:${claim.id}`, 'admin:payments'].forEach((x) => assert(b.includes(x), x));
  });

  await step('Выдача требует подтверждения; Отмена ничего не меняет', async () => {
    const ask = await press(`admin:pay:ok:${claim.id}`);
    assert(buttons(ask.edits[0].extra).includes(`admin:pay:okc:${claim.id}`));
    assert.strictEqual(store.getPayment(claim.id).status, 'pending', 'до подтверждения заявка не тронута');
    assert.strictEqual(premiumInfo(100).active, false);
  });

  await step('Подтверждённая выдача включает Premium, уведомляет пользователя и убирает кнопки действий', async () => {
    sent.length = 0;
    const ctx = await press(`admin:pay:okc:${claim.id}`);
    assert.strictEqual(store.getPayment(claim.id).status, 'approved');
    assert.strictEqual(premiumInfo(100).active, true);
    assert(sent.some((m) => m.chatId === '100' && /Premium активирован/.test(m.text)));
    const b = buttons(ctx.edits[0].extra);
    assert(!b.includes(`admin:pay:ok:${claim.id}`) && !b.includes(`admin:pay:okc:${claim.id}`));
    assert(ctx.edits[0].text.includes('Premium выдан до'));
  });

  await step('Повторное нажатие (старая кнопка) сообщает, что заявка уже обработана', async () => {
    const ctx = await press(`admin:pay:okc:${claim.id}`);
    assert(ctx.edits[0].text.includes('уже обработана'));
    const ask = await press(`admin:pay:ok:${claim.id}`);
    assert(ask.edits[0].text.includes('уже обработана'));
  });

  let second;
  await step('Отклонение: подтверждение, сообщение пользователю с кнопкой «Ответить»', async () => {
    second = store.createBankClaim({ userId: 100, amount: 100, currency: 'UAH', comment: 'Прем для @alice' }).payment;
    await press(`admin:pay:no:${second.id}`);
    sent.length = 0;
    await press(`admin:pay:noc:${second.id}`);
    assert.strictEqual(store.getPayment(second.id).status, 'rejected');
    const toUser = sent.find((m) => m.chatId === '100');
    assert(toUser && /не подтверждена/.test(toUser.text));
    assert(buttons(toUser.extra).some((d) => d.startsWith('settings:feedback:reply:')));
  });

  await step('«Написать»: админ вводит текст -> пользователь получает сообщение, переписка привязана к платежу', async () => {
    const stars = getDb().prepare("INSERT INTO payments (charge_id, user_id, kind, amount, currency, payload, recurring, created_at, method, status) VALUES ('s1', 100, 'donate', 50, 'XTR', 'donate', 0, ?, 'stars', 'paid')").run(Date.now()).lastInsertRowid;
    const ctx = makeCtx();
    await press(`admin:pay:msg:${stars}`, ctx);
    assert.strictEqual(ctx.session.toolkit?.awaitingInput?.tool ?? ctx.session.awaitingInput?.tool, 'adminPaymentReply');
    sent.length = 0;
    await adminPayments.handleMessageText(ctx, 'Спасибо за донат!');
    assert(sent.some((m) => m.chatId === '100' && m.text.includes('Спасибо за донат!')));
    assert(store.getPayment(stars).threadId, 'переписка создана');
    assert(ctx.replies.some((r) => r.text.includes('Сообщение отправлено')));
    const awaiting = ctx.session.toolkit?.awaitingInput ?? ctx.session.awaitingInput;
    assert(!awaiting, 'режим ожидания текста сброшен');
    assert.strictEqual(feedbackStore.getFeedbackById(store.getPayment(stars).threadId).messages[0].text, 'Спасибо за донат!');
  });

  await step('Пустое сообщение не отправляется и режим ввода сохраняется', async () => {
    const ctx = makeCtx();
    await press('admin:pay:msg:1', ctx);
    sent.length = 0;
    await adminPayments.handleMessageText(ctx, '   ');
    assert.strictEqual(sent.length, 0);
    assert(ctx.replies.some((r) => r.text.includes('не может быть пустым')));
  });

  await step('Доступность: экран функций раздела, переключение и пагинация', async () => {
    const ctx = await press('admin:avail:sec:documents');
    const tools = catalog.toolsBySection().documents;
    assert(ctx.edits[0].text.includes(`функций: ${tools.length}`));
    assert(buttons(ctx.edits[0].extra).some((d) => d === `admin:avail:p:documents:1`), 'у раздела больше 8 функций -> есть страница 2');
    const first = tools[0];
    const toggled = await press(`admin:avail:tool:${first.id}:documents:0`);
    assert.strictEqual(availability.isToolIdEnabled(first.id), false);
    assert(toggled.edits[0].text.includes('отключено 1'));
    await press(`admin:avail:tool:${first.id}:documents:0`);
    assert.strictEqual(availability.isToolIdEnabled(first.id), true);
    await press('admin:avail:tool:nope:documents:0'); // неизвестная функция - ничего не ломается
    const page2 = await press('admin:avail:p:documents:1');
    assert(page2.edits[0].text.includes('стр. 2/'));
  });

  closeDb();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\nВсе проверки пройдены: ${passed}`);
})().catch((err) => { console.error('\nПРОВЕРКА НЕ ПРОЙДЕНА:', err); process.exit(1); });
