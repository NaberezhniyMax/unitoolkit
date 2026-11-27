const { Markup } = require('telegraf');
const store = require('./paymentStore');
const feedbackStore = require('./feedbackStore');
const { getDb } = require('./db');
const { getAdminIds } = require('./admins');
const { extendPremium } = require('./premium');
const { trackUser, setBotBlocked } = require('./userStore');
const { escapeHtml, formatDateTime } = require('./textFormat');

// Всё, что происходит с платежом ПОСЛЕ его появления: уведомление администраторов в бот (с кнопками, как у отзывов),
// выдача или отклонение заявки на банку, личное сообщение пользователю. Модуль общий для бота и Mini App-админки:
// оба вызывают одни и те же функции, поэтому поведение совпадает.

const STATUS_LABEL = {
  [store.STATUS_PAID]: '✅ Оплачено',
  [store.STATUS_PENDING]: '⏳ Ждёт проверки',
  [store.STATUS_APPROVED]: '✅ Premium выдан',
  [store.STATUS_REJECTED]: '❌ Отклонена',
};
const METHOD_LABEL = { [store.METHOD_STARS]: 'Telegram Stars', [store.METHOD_BANK]: 'Банка' };
const KIND_LABEL = { premium: 'Premium', donate: 'Донат' };

const fmtMoney = (p) => (p.currency === 'XTR' ? `${p.amount} ⭐` : `${p.amount} ${p.currency}`);
const fmtDate = (ms) => new Date(ms).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const whoHtml = (p) => escapeHtml(p.username ? `@${p.username}` : p.name);
const isoOf = (ms) => new Date(ms).toISOString();

/** Комментарий к переводу на банку. Без username - по ID, чтобы администратор мог однозначно найти пользователя. */
function bankComment(user) {
  return user?.username ? `Прем для @${user.username}` : `Прем для ID ${user?.id}`;
}

/** Карточка платежа (HTML для Telegram): одинаковая в уведомлении, списке и просмотре. */
function paymentCardHtml(p) {
  const lines = [
    `💳 <b>Оплата #${p.id}</b> · ${STATUS_LABEL[p.status] || escapeHtml(p.status)}`,
    `👤 ${whoHtml(p)} · <code>${p.userId}</code>`,
    `🧾 ${KIND_LABEL[p.kind] || escapeHtml(p.kind)}${p.recurring ? ' (автопродление)' : ''} · ${METHOD_LABEL[p.method] || escapeHtml(p.method)} · <b>${escapeHtml(fmtMoney(p))}</b>`,
  ];
  if (p.comment) lines.push(`💬 Комментарий: <code>${escapeHtml(p.comment)}</code>`);
  lines.push(`🕒 ${formatDateTime(isoOf(p.createdAt))}`);
  if (p.resolvedAt) lines.push(`🛠 Обработана: ${formatDateTime(isoOf(p.resolvedAt))} · админ <code>${p.resolvedBy}</code>`);
  return lines.join('\n');
}

/** Кнопки под карточкой. «Выдать/Отклонить» есть только у заявки на банку, которая ещё ждёт проверки. */
function paymentKeyboard(p, { withOpen = true, extraRows = [] } = {}) {
  const rows = [];
  if (p.method === store.METHOD_BANK && p.status === store.STATUS_PENDING) {
    rows.push([
      Markup.button.callback('✅ Выдать Premium', `admin:pay:ok:${p.id}`),
      Markup.button.callback('❌ Отклонить', `admin:pay:no:${p.id}`),
    ]);
  }
  const second = [Markup.button.callback('✉️ Написать', `admin:pay:msg:${p.id}`)];
  if (withOpen) second.push(Markup.button.callback('📂 Открыть', `admin:pay:view:${p.id}`));
  rows.push(second, ...extraRows);
  return Markup.inlineKeyboard(rows);
}

function newPaymentHeader(p) {
  if (p.method === store.METHOD_BANK) return '🏦 <b>Новая оплата на банку</b> - нужна проверка';
  if (p.kind === 'donate') return '💜 <b>Новый донат</b>';
  return p.recurring ? '🔁 <b>Продление Premium</b>' : '⭐ <b>Новая оплата Premium</b>';
}

/**
 * Уведомляет ВСЕХ администраторов (ADMIN_ID) о новом платеже: карточка + кнопки.
 * Сбой доставки одному админу (не писал боту и т.п.) не мешает остальным.
 * silent - без звука (автопродления Stars: их может быть много).
 * @returns {Promise<number>} сколько администраторов получили уведомление
 */
async function notifyAdminsNewPayment(telegram, payment, { silent = false } = {}) {
  const hint = payment.method === store.METHOD_BANK && payment.status === store.STATUS_PENDING
    ? '\n\nСверьте поступление на банку: сумма и комментарий должны совпасть. Затем нажмите «Выдать Premium».'
    : '';
  const body = `${newPaymentHeader(payment)}\n\n${paymentCardHtml(payment)}${hint}`;

  const results = await Promise.all(getAdminIds().map(async (adminId) => {
    try {
      await telegram.sendMessage(adminId, body, { parse_mode: 'HTML', disable_notification: silent, ...paymentKeyboard(payment) });
      return true;
    } catch (err) {
      console.error(`Не удалось уведомить администратора ${adminId} об оплате #${payment.id}:`, err.message);
      return false;
    }
  }));
  return results.filter(Boolean).length;
}

/** Отправка пользователю; 403 (заблокировал бота) запоминается, как при рассылке. Возвращает true, если доставлено. */
async function tryNotifyUser(telegram, userId, html, extra = {}) {
  try {
    await telegram.sendMessage(userId, html, { parse_mode: 'HTML', ...extra });
    return true;
  } catch (err) {
    if (err?.response?.error_code === 403) setBotBlocked(userId, true);
    console.error(`Не удалось написать пользователю ${userId}:`, err.message);
    return false;
  }
}

/**
 * Личное сообщение пользователю по платежу. Переписка заводится при первом сообщении и дальше работает
 * как отзывы: у пользователя кнопка «Ответить», ответ приходит администраторам с кнопками, как новый отзыв.
 * Если доставить не удалось - ничего не сохраняется, исключение уходит вызывающему.
 * @returns {Promise<number>} id переписки
 */
async function messageUser(telegram, payment, text, title = null) {
  const existing = payment.threadId ? feedbackStore.getFeedbackById(payment.threadId) : null;
  const thread = existing || feedbackStore.startAdminThread({
    userId: payment.userId, username: payment.username, firstName: payment.name, text,
  });

  const body = `${title || `💳 <b>Сообщение по оплате #${payment.id}</b>`}\n\n${escapeHtml(text)}`;
  try {
    await telegram.sendMessage(payment.userId, body, {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([[Markup.button.callback('💬 Ответить', `settings:feedback:reply:${thread.id}`)]]),
    });
  } catch (err) {
    if (err?.response?.error_code === 403) setBotBlocked(payment.userId, true);
    if (!existing) feedbackStore.deleteFeedback(thread.id);
    throw err;
  }

  if (existing) feedbackStore.addAdminReply(thread.id, text);
  else store.setThread(payment.id, thread.id);
  return thread.id;
}

/**
 * Заявка на банку от пользователя. Повторное нажатие возвращает уже открытую заявку без второго уведомления.
 * @returns {Promise<{ payment, created, tooMany? }>}
 */
async function submitBankClaim(telegram, telegramUser, { amount, currency }) {
  trackUser(telegramUser); // строка пользователя нужна, иначе срок Premium некуда записать
  const result = store.createBankClaim({ userId: telegramUser.id, amount, currency, comment: bankComment(telegramUser) });
  if (result.created) await notifyAdminsNewPayment(telegram, result.payment);
  return result;
}

/** Выдача Premium по заявке одной транзакцией: статус и срок меняются вместе или не меняются вовсе. */
function approveInDb(id, adminId, now = Date.now()) {
  return getDb().transaction(() => {
    const payment = store.getPayment(id);
    if (!payment || payment.method !== store.METHOD_BANK) return { ok: false, reason: 'not_found' };
    if (!getDb().prepare('SELECT 1 FROM users WHERE id = ?').get(payment.userId)) return { ok: false, reason: 'no_user', payment };
    if (!store.resolveBankPayment(id, store.STATUS_APPROVED, adminId, now)) return { ok: false, reason: 'resolved', payment };
    const until = extendPremium(payment.userId, NaN, now);
    return { ok: true, payment: store.getPayment(id), until };
  })();
}

/** @returns {Promise<{ ok, reason?, payment, until?, delivered? }>} delivered - получил ли пользователь сообщение в боте */
async function approveBankPayment(telegram, id, adminId) {
  const result = approveInDb(id, adminId);
  if (!result.ok) return result;
  result.delivered = await tryNotifyUser(telegram, result.payment.userId, [
    `✅ <b>Premium активирован</b> до ${fmtDate(result.until)}.`,
    '',
    `Оплата #${result.payment.id} подтверждена, лимиты и баланс уже увеличены. Корона появится рядом с логотипом в приложении. Спасибо за поддержку!`,
  ].join('\n'));
  return result;
}

const REJECT_TEXT = 'Мы не нашли ваш перевод на банку (или сумма и комментарий не совпали), поэтому Premium не выдан.\n\nЕсли вы действительно оплатили, ответьте на это сообщение: укажите сумму, время перевода и ваш @username - администратор проверит вручную.';

/** Отклонение заявки. Пользователю уходит объяснение с кнопкой «Ответить» (заводится переписка). */
async function rejectBankPayment(telegram, id, adminId) {
  const payment = store.getPayment(id);
  if (!payment || payment.method !== store.METHOD_BANK) return { ok: false, reason: 'not_found' };
  if (!store.resolveBankPayment(id, store.STATUS_REJECTED, adminId)) return { ok: false, reason: 'resolved', payment };

  let delivered = true;
  try {
    await messageUser(telegram, payment, REJECT_TEXT, `❌ <b>Оплата #${payment.id} не подтверждена</b>`);
  } catch (err) {
    delivered = false;
  }
  return { ok: true, payment: store.getPayment(id), delivered };
}

module.exports = {
  bankComment,
  paymentCardHtml,
  paymentKeyboard,
  notifyAdminsNewPayment,
  messageUser,
  submitBankClaim,
  approveBankPayment,
  rejectBankPayment,
  STATUS_LABEL,
  METHOD_LABEL,
  fmtMoney,
};
