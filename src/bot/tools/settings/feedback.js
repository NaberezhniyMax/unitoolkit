const { Markup } = require('telegraf');
const { getAdminIds } = require('../../../utils/admins');
const { getSettingsBackKeyboard } = require('../../keyboards/settingsKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { addFeedback } = require('../../../utils/feedbackStore');
const { escapeHtml, formatDateTime, truncate } = require('../../../utils/textFormat');

const TOOL_NAME = 'feedback';
const TITLE = '💬 *Обратная связь*';
const MAX_LENGTH = 2000;

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitText', {});
  await ctx.editMessageText(`${TITLE} \n\n Есть идеи или предложения?\n\n ✏️ Напишите отзыв, идею или сообщите о проблеме - я прочитаю каждое сообщение.`, {
    parse_mode: 'Markdown',
    ...getSettingsBackKeyboard(),
  });
}

/** Пользователь отвечает на ответ администратора: сообщение уйдёт в ту же переписку. */
async function startReplyFlow(ctx, feedbackId) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitReply', { parentId: feedbackId });
  await ctx.reply(`${TITLE}\n\n✏️ Напишите ваш ответ - он придёт администратору в ту же переписку (отзыв #${feedbackId}).`, {
    parse_mode: 'Markdown',
    ...Markup.inlineKeyboard([[Markup.button.callback('❌ Отмена', 'settings:feedback:cancel')]]),
  });
}

function senderLabel(ctx) {
  const from = ctx.from || {};
  const name = [from.first_name, from.last_name].filter(Boolean).join(' ');
  return from.username ? `@${from.username}` : (name || `id ${from.id}`);
}

/**
 * Уведомляет ВСЕХ администраторов (ADMIN_ID, можно несколько через запятую) о новом
 * сообщении в отзывах с кнопками "Ответить" / "Открыть". Автору отзыва уведомление не
 * шлётся. Сбой доставки одному админу (не писал боту и т.п.) не мешает остальным и не
 * ломает отправку отзыва.
 */
async function notifyAdmin(ctx, entry, text, isContinuation) {
  const recipients = getAdminIds().filter((id) => id !== String(ctx.from?.id));
  if (!recipients.length) return;

  const header = isContinuation
    ? `🔔 <b>Новое сообщение в отзыве #${entry.id}</b>`
    : `🔔 <b>Новый отзыв #${entry.id}</b>`;

  const body = [
    header,
    `От: ${escapeHtml(senderLabel(ctx))} · <code>${ctx.from?.id}</code>`,
    formatDateTime(new Date().toISOString()),
    '',
    escapeHtml(truncate(text, 1500)),
  ].join('\n');

  const keyboard = Markup.inlineKeyboard([[
    Markup.button.callback('✉️ Ответить', `admin:fb:reply:${entry.id}`),
    Markup.button.callback('📂 Открыть', `admin:fb:view:${entry.id}`),
  ]]);

  await Promise.all(recipients.map(async (adminId) => {
    try {
      await ctx.telegram.sendMessage(adminId, body, { parse_mode: 'HTML', ...keyboard });
    } catch (err) {
      console.error(`Не удалось уведомить администратора ${adminId} об отзыве:`, err.message);
    }
  }));
}

function registerActions(bot) {
  bot.action('settings:feedback', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });

  // Кнопка "Ответить" под сообщением администратора в личке пользователя.
  bot.action(/^settings:feedback:reply:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    await startReplyFlow(ctx, Number(ctx.match[1]));
  });

  bot.action('settings:feedback:cancel', async (ctx) => {
    await ctx.answerCbQuery();
    clearAwaitingInput(ctx);
    await ctx.reply('Отправка отменена.', getSettingsBackKeyboard());
  });
}

async function handleTextInput(ctx, text) {
  const awaiting = ctx.session?.awaitingInput;
  const parentId = awaiting?.step === 'awaitReply' ? awaiting.params?.parentId : null;
  clearAwaitingInput(ctx);

  const value = String(text || '').trim().slice(0, MAX_LENGTH);

  if (!value) {
    await ctx.reply(`${TITLE}\n\n⚠️ Отзыв не может быть пустым.`, { parse_mode: 'Markdown', ...getSettingsBackKeyboard() });
    return;
  }

  const entry = addFeedback({
    userId: ctx.from?.id,
    username: ctx.from?.username,
    firstName: ctx.from?.first_name,
    text: value,
    parentId,
  });

  const isContinuation = Boolean(parentId) && entry.messages.length > 1;
  await notifyAdmin(ctx, entry, value, isContinuation);

  await ctx.reply(
    `${TITLE}\n\n✅ ${isContinuation ? 'Ответ отправлен разрабу.' : 'Спасибо! Ваш отзыв сохранён.'}`,
    { parse_mode: 'Markdown', ...getSettingsBackKeyboard() },
  );
} 

module.exports = { TOOL_NAME, registerActions, handleTextInput };
