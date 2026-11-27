const { Markup } = require('telegraf');
const store = require('../../utils/paymentStore');
const flow = require('../../utils/paymentFlow');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../utils/session');
const { escapeHtml, formatDateTime } = require('../../utils/textFormat');
const { getViewState, render, pageCount, clampPage, pagerRow } = require('./adminUi');

// Раздел админ-панели «Оплаты»: Telegram Stars и переводы на банку. Заявки на банку подтверждаются здесь же
// (или кнопками прямо под уведомлением о новой оплате). Кнопка «Написать» - личное сообщение пользователю,
// дальше всё как у отзывов: он отвечает кнопкой, ответ приходит администраторам с кнопками.

const PAYMENTS_PER_PAGE = 6;
const VIEW_KEY = 'adminPaymentsView';
const REPLY_TOOL = 'adminPaymentReply';
const MAX_MESSAGE_LENGTH = 3500;

const FILTERS = [
  { id: 'all', label: 'Все', query: {} },
  { id: 'pending', label: 'Ждут проверки', query: { status: store.STATUS_PENDING } },
  { id: 'bank', label: 'Банка', query: { method: store.METHOD_BANK } },
  { id: 'stars', label: 'Telegram Stars', query: { method: store.METHOD_STARS } },
];
const STATUS_ICON = {
  [store.STATUS_PAID]: '✅', [store.STATUS_PENDING]: '⏳', [store.STATUS_APPROVED]: '✅', [store.STATUS_REJECTED]: '❌',
};

const backToList = [Markup.button.callback('⬅ К списку', 'admin:payments')];
const isoOf = (ms) => new Date(ms).toISOString();

function view(ctx) {
  return getViewState(ctx, VIEW_KEY, { filter: 'all', page: 0 });
}

function who(p) {
  return escapeHtml(p.username ? `@${p.username}` : p.name);
}

async function showPayments(ctx, requestedPage) {
  const state = view(ctx);
  const filter = FILTERS.find((f) => f.id === state.filter) || FILTERS[0];
  const { total } = store.listPayments({ ...filter.query, limit: 1 });
  state.page = clampPage(requestedPage ?? state.page, total, PAYMENTS_PER_PAGE);
  const { items } = store.listPayments({ ...filter.query, limit: PAYMENTS_PER_PAGE, offset: state.page * PAYMENTS_PER_PAGE });

  const lines = items.map((p) => `<b>#${p.id}</b> ${STATUS_ICON[p.status] || ''} · ${who(p)}\n${escapeHtml(flow.fmtMoney(p))} · ${flow.METHOD_LABEL[p.method]} · ${formatDateTime(isoOf(p.createdAt))}`);

  const text = [
    '💳 <b>Оплаты</b>',
    '',
    `⏳ Ждут проверки (банка): <b>${store.pendingCount()}</b>`,
    `Фильтр: <b>${filter.label}</b> · всего ${total} · стр. ${state.page + 1}/${pageCount(total, PAYMENTS_PER_PAGE)}`,
    '',
    lines.length ? lines.join('\n\n') : '<i>Платежей по этому фильтру нет.</i>',
  ].join('\n');

  const rows = items.map((p) => [Markup.button.callback(`📂 #${p.id} ${STATUS_ICON[p.status] || ''}`, `admin:pay:view:${p.id}`)]);
  const pager = pagerRow('admin:pay:p', state.page, total, PAYMENTS_PER_PAGE);
  if (pager.length) rows.push(pager);
  rows.push([Markup.button.callback(`📌 Фильтр: ${filter.label}`, 'admin:pay:filter')]);
  rows.push([Markup.button.callback('⬅ Назад', 'settings:admin_panel')]);

  await render(ctx, text, Markup.inlineKeyboard(rows));
}

async function notFound(ctx) {
  await render(ctx, '⚠️ Платёж не найден.', Markup.inlineKeyboard([backToList]));
}

/** Карточка платежа с кнопками действий. note - строка результата последнего действия. */
async function showPayment(ctx, id, note = '') {
  const payment = store.getPayment(id);
  if (!payment) return notFound(ctx);
  const text = note ? `${flow.paymentCardHtml(payment)}\n\n${note}` : flow.paymentCardHtml(payment);
  return render(ctx, text, flow.paymentKeyboard(payment, { withOpen: false, extraRows: [backToList] }));
}

/** Выдача и отклонение меняют платёж необратимо, поэтому сначала - подтверждение (кнопка может быть под старым уведомлением). */
async function askConfirm(ctx, id, action) {
  const payment = store.getPayment(id);
  if (!payment) return notFound(ctx);
  if (payment.status !== store.STATUS_PENDING) return showPayment(ctx, id, 'ℹ️ Заявка уже обработана.');

  const question = action === 'ok'
    ? `Выдать Premium пользователю ${who(payment)} на 30 дней?\nУбедитесь, что перевод <b>${escapeHtml(flow.fmtMoney(payment))}</b> с комментарием <code>${escapeHtml(payment.comment || '')}</code> поступил на банку.`
    : `Отклонить заявку #${payment.id}? Пользователь получит сообщение, что перевод не найден, и сможет ответить на него.`;
  const confirm = action === 'ok'
    ? Markup.button.callback('✅ Да, выдать', `admin:pay:okc:${payment.id}`)
    : Markup.button.callback('❌ Да, отклонить', `admin:pay:noc:${payment.id}`);

  return render(ctx, `${flow.paymentCardHtml(payment)}\n\n${question}`, Markup.inlineKeyboard([
    [confirm, Markup.button.callback('↩️ Отмена', `admin:pay:view:${payment.id}`)],
  ]));
}

const DELIVERY_NOTE = (delivered) => (delivered ? 'Пользователь уведомлён.' : '⚠️ Сообщение пользователю не доставлено (возможно, он заблокировал бота).');
const FAIL_NOTE = {
  not_found: '⚠️ Заявка не найдена.',
  no_user: '⚠️ Пользователя нет в базе - Premium выдать некому.',
  resolved: 'ℹ️ Заявка уже обработана (возможно, другим администратором).',
};

async function doApprove(ctx, id) {
  const result = await flow.approveBankPayment(ctx.telegram, id, ctx.from.id);
  if (!result.ok) return showPayment(ctx, id, FAIL_NOTE[result.reason]);
  const until = new Date(result.until).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  return showPayment(ctx, id, `✅ Premium выдан до ${until}. ${DELIVERY_NOTE(result.delivered)}`);
}

async function doReject(ctx, id) {
  const result = await flow.rejectBankPayment(ctx.telegram, id, ctx.from.id);
  if (!result.ok) return showPayment(ctx, id, FAIL_NOTE[result.reason]);
  return showPayment(ctx, id, `❌ Заявка отклонена. ${DELIVERY_NOTE(result.delivered)}`);
}

/** Шаг «напишите сообщение»: новое сообщение (не правка), чтобы уведомление с кнопками осталось в чате. */
async function startMessage(ctx, id) {
  const payment = store.getPayment(id);
  if (!payment) {
    await ctx.reply('⚠️ Платёж не найден.');
    return;
  }

  setAwaitingInput(ctx, REPLY_TOOL, 'awaitText', { id: payment.id });
  await ctx.reply(
    [
      `✉️ <b>Сообщение по оплате #${payment.id}</b> · ${who(payment)}`,
      '',
      'Отправьте текст - он придёт пользователю прямо в этот бот. Он сможет ответить кнопкой «Ответить», и ответ придёт сюда как новый отзыв.',
    ].join('\n'),
    { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ Отмена', `admin:pay:cancel:${payment.id}`)]]) },
  );
}

/** Делегируется из tools/settings/adminPaymentReply.js - textInputRouter находит обработчик по TOOL_NAME. */
async function handleMessageText(ctx, text) {
  const awaiting = getAwaitingInput(ctx);
  if (!awaiting || awaiting.tool !== REPLY_TOOL) return;

  const value = String(text || '').trim().slice(0, MAX_MESSAGE_LENGTH);
  if (!value) {
    await ctx.reply('⚠️ Сообщение не может быть пустым - отправьте текст или нажмите «Отмена».');
    return;
  }

  const payment = store.getPayment(awaiting.params.id);
  clearAwaitingInput(ctx);
  if (!payment) {
    await ctx.reply('⚠️ Платёж не найден.');
    return;
  }

  try {
    await flow.messageUser(ctx.telegram, payment, value);
  } catch (err) {
    await ctx.reply(
      `⚠️ Не удалось доставить сообщение (${escapeHtml(err.description || err.message)}). Возможно, пользователь заблокировал бота.`,
      { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('✉️ Попробовать снова', `admin:pay:msg:${payment.id}`)], backToList]) },
    );
    return;
  }

  await ctx.reply(`✅ Сообщение отправлено пользователю (оплата #${payment.id}).`, Markup.inlineKeyboard([
    [Markup.button.callback('📂 Открыть платёж', `admin:pay:view:${payment.id}`)],
    backToList,
  ]));
}

function register(bot, guarded) {
  bot.action('admin:payments', guarded((ctx) => showPayments(ctx, 0)));
  bot.action(/^admin:pay:p:(\d+)$/, guarded((ctx) => showPayments(ctx, Number(ctx.match[1]))));
  bot.action('admin:pay:filter', guarded(async (ctx) => {
    const state = view(ctx);
    const index = FILTERS.findIndex((f) => f.id === state.filter);
    state.filter = FILTERS[(index + 1) % FILTERS.length].id;
    await showPayments(ctx, 0);
  }));
  bot.action(/^admin:pay:view:(\d+)$/, guarded((ctx) => showPayment(ctx, ctx.match[1])));
  bot.action(/^admin:pay:ok:(\d+)$/, guarded((ctx) => askConfirm(ctx, ctx.match[1], 'ok')));
  bot.action(/^admin:pay:no:(\d+)$/, guarded((ctx) => askConfirm(ctx, ctx.match[1], 'no')));
  bot.action(/^admin:pay:okc:(\d+)$/, guarded((ctx) => doApprove(ctx, ctx.match[1])));
  bot.action(/^admin:pay:noc:(\d+)$/, guarded((ctx) => doReject(ctx, ctx.match[1])));
  bot.action(/^admin:pay:msg:(\d+)$/, guarded((ctx) => startMessage(ctx, ctx.match[1])));
  bot.action(/^admin:pay:cancel:(\d+)$/, guarded(async (ctx) => {
    clearAwaitingInput(ctx);
    await showPayment(ctx, ctx.match[1]);
  }));
}

module.exports = { register, handleMessageText, REPLY_TOOL };
