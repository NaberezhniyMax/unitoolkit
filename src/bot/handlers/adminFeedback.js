const { Markup } = require('telegraf');
const feedbackStore = require('../../utils/feedbackStore');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../utils/session');
const { escapeHtml, formatDateTime, truncate } = require('../../utils/textFormat');
const { getViewState, render, pageCount, clampPage, pagerRow } = require('./adminUi');

const FEEDBACK_PER_PAGE = 6;
const VIEW_KEY = 'adminFeedbackView';
const REPLY_TOOL = 'adminFeedbackReply';
const MAX_REPLY_LENGTH = 3500;
const MAX_THREAD_TEXT = 3300; // запас под лимит сообщения Telegram (4096) с учётом разметки

const STATUS_ICONS = { [feedbackStore.STATUS_NEW]: '🆕', [feedbackStore.STATUS_ANSWERED]: '✅' };
const STATUS_LABELS = { [feedbackStore.STATUS_NEW]: 'Ждёт ответа', [feedbackStore.STATUS_ANSWERED]: 'Отвечено' };

function view(ctx) {
  return getViewState(ctx, VIEW_KEY, { status: null, page: 0 });
}

function who(entry) {
  const name = entry.username ? `@${entry.username}` : (entry.firstName || `id ${entry.userId}`);
  return escapeHtml(name);
}

function lastUserText(entry) {
  const mine = [...entry.messages].reverse().find((m) => m.from === 'user');
  return mine ? mine.text : '';
}

async function showFeedback(ctx, requestedPage) {
  const state = view(ctx);
  const items = feedbackStore.listFeedback(state.status);
  state.page = clampPage(requestedPage ?? state.page, items.length, FEEDBACK_PER_PAGE);
  const start = state.page * FEEDBACK_PER_PAGE;
  const pageItems = items.slice(start, start + FEEDBACK_PER_PAGE);

  const lines = pageItems.map((f) => [
    `<b>#${f.id}</b> ${STATUS_ICONS[f.status]} · ${who(f)} · ${formatDateTime(f.updatedAt || f.createdAt)}`,
    escapeHtml(truncate(lastUserText(f), 140)),
  ].join('\n'));

  const text = [
    '📬 <b>Отзывы</b>',
    '',
    `Всего: <b>${feedbackStore.getFeedbackCount()}</b> · 🆕 Ждут ответа: ${feedbackStore.getFeedbackCount(feedbackStore.STATUS_NEW)} · ✅ Отвечено: ${feedbackStore.getFeedbackCount(feedbackStore.STATUS_ANSWERED)}`,
    `Фильтр: <b>${state.status ? STATUS_LABELS[state.status] : 'Все'}</b> · стр. ${state.page + 1}/${pageCount(items.length, FEEDBACK_PER_PAGE)}`,
    '',
    lines.length ? lines.join('\n\n') : '<i>Отзывов по этому фильтру нет.</i>',
  ].join('\n');

  const rows = pageItems.map((f) => [
    Markup.button.callback(`📂 #${f.id}`, `admin:fb:view:${f.id}`),
    Markup.button.callback(`✉️ Ответить #${f.id}`, `admin:fb:reply:${f.id}`),
  ]);
  const pager = pagerRow('admin:fb:p', state.page, items.length, FEEDBACK_PER_PAGE);
  if (pager.length) rows.push(pager);
  rows.push([Markup.button.callback(`📌 Фильтр: ${state.status ? STATUS_LABELS[state.status] : 'Все'}`, 'admin:fb:st')]);
  rows.push([Markup.button.callback('⬅ Назад', 'settings:admin_panel')]);

  await render(ctx, text, Markup.inlineKeyboard(rows));
}

/** Переписка целиком; если не помещается в сообщение - показываются последние реплики. */
function formatThread(entry) {
  const blocks = entry.messages.map((m) => {
    const author = m.from === 'admin' ? '🛠 <b>Админ</b>' : `👤 <b>${who(entry)}</b>`;
    return `${author} · ${formatDateTime(m.at)}\n${escapeHtml(m.text)}`;
  });

  const kept = [];
  let size = 0;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    if (size + blocks[i].length > MAX_THREAD_TEXT && kept.length) break;
    kept.unshift(blocks[i].length > MAX_THREAD_TEXT ? `${blocks[i].slice(0, MAX_THREAD_TEXT)}…` : blocks[i]);
    size += blocks[i].length;
  }

  const skipped = blocks.length - kept.length;
  return `${skipped > 0 ? `<i>...ранние сообщения скрыты (${skipped})</i>\n\n` : ''}${kept.join('\n\n')}`;
}

async function showThread(ctx, id) {
  const entry = feedbackStore.getFeedbackById(id);
  if (!entry) {
    await render(ctx, '⚠️ Отзыв не найден.', Markup.inlineKeyboard([[Markup.button.callback('⬅ К списку', 'admin:feedback')]]));
    return;
  }

  const text = [
    `📬 <b>Отзыв #${entry.id}</b> · ${STATUS_ICONS[entry.status]} ${STATUS_LABELS[entry.status]}`,
    `👤 ${who(entry)} · <code>${entry.userId}</code>`,
    `🕒 Создан: ${formatDateTime(entry.createdAt)}`,
    '',
    formatThread(entry),
  ].join('\n');

  await render(ctx, text, Markup.inlineKeyboard([
    [Markup.button.callback('✉️ Ответить', `admin:fb:reply:${entry.id}`)],
    [Markup.button.callback('⬅ К списку', 'admin:feedback')],
  ]));
}

/**
 * Шаг "напишите ответ". Новое сообщение (а не редактирование): кнопка "Ответить" может быть
 * под уведомлением о новом отзыве, и оно должно остаться в чате.
 */
async function startReply(ctx, id) {
  const entry = feedbackStore.getFeedbackById(id);
  if (!entry) {
    await ctx.reply('⚠️ Отзыв не найден.');
    return;
  }

  setAwaitingInput(ctx, REPLY_TOOL, 'awaitReply', { id: entry.id });
  await ctx.reply(
    [
      `✉️ <b>Ответ на отзыв #${entry.id}</b> · ${who(entry)}`,
      '',
      `<blockquote>${escapeHtml(truncate(lastUserText(entry), 500))}</blockquote>`,
      '',
      'Отправьте текст ответа - он придёт пользователю прямо в этот бот.',
    ].join('\n'),
    {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([[Markup.button.callback('❌ Отмена', `admin:fb:cancel:${entry.id}`)]]),
    },
  );
}

/** Делегируется из tools/settings/adminFeedbackReply.js - textInputRouter находит обработчик по TOOL_NAME. */
async function handleReplyText(ctx, text) {
  const awaiting = getAwaitingInput(ctx);
  if (!awaiting || awaiting.tool !== REPLY_TOOL) return;

  const value = String(text || '').trim().slice(0, MAX_REPLY_LENGTH);
  if (!value) {
    await ctx.reply('⚠️ Ответ не может быть пустым - отправьте текст или нажмите «Отмена».');
    return;
  }

  const entry = feedbackStore.getFeedbackById(awaiting.params.id);
  clearAwaitingInput(ctx);

  if (!entry) {
    await ctx.reply('⚠️ Отзыв не найден.');
    return;
  }

  const body = [
    `📬 <b>Ответ на ваш отзыв #${entry.id}</b>`,
    '',
    `<blockquote>${escapeHtml(truncate(lastUserText(entry), 300))}</blockquote>`,
    '',
    escapeHtml(value),
  ].join('\n');

  try {
    await ctx.telegram.sendMessage(entry.userId, body, {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([[Markup.button.callback('💬 Ответить', `settings:feedback:reply:${entry.id}`)]]),
    });
  } catch (err) {
    // Чаще всего - пользователь заблокировал бота. Ответ НЕ помечаем отправленным.
    await ctx.reply(
      `⚠️ Не удалось доставить ответ пользователю (${escapeHtml(err.description || err.message)}). Возможно, он заблокировал бота.`,
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [Markup.button.callback('✉️ Попробовать снова', `admin:fb:reply:${entry.id}`)],
          [Markup.button.callback('⬅ К списку', 'admin:feedback')],
        ]),
      },
    );
    return;
  }

  feedbackStore.addAdminReply(entry.id, value);
  await ctx.reply(`✅ Ответ отправлен пользователю (отзыв #${entry.id}).`, {
    ...Markup.inlineKeyboard([
      [Markup.button.callback('📂 Открыть переписку', `admin:fb:view:${entry.id}`)],
      [Markup.button.callback('⬅ К списку', 'admin:feedback')],
    ]),
  });
}

function register(bot, guarded) {
  bot.action('admin:feedback', guarded((ctx) => showFeedback(ctx, 0)));
  bot.action(/^admin:fb:p:(\d+)$/, guarded((ctx) => showFeedback(ctx, Number(ctx.match[1]))));
  bot.action('admin:fb:st', guarded(async (ctx) => {
    const state = view(ctx);
    const order = [null, feedbackStore.STATUS_NEW, feedbackStore.STATUS_ANSWERED];
    state.status = order[(order.indexOf(state.status) + 1) % order.length];
    await showFeedback(ctx, 0);
  }));
  bot.action(/^admin:fb:view:(\d+)$/, guarded((ctx) => showThread(ctx, ctx.match[1])));
  bot.action(/^admin:fb:reply:(\d+)$/, guarded((ctx) => startReply(ctx, ctx.match[1])));
  bot.action(/^admin:fb:cancel:(\d+)$/, guarded(async (ctx) => {
    clearAwaitingInput(ctx);
    await showThread(ctx, ctx.match[1]);
  }));
}

module.exports = { register, showFeedback, handleReplyText, REPLY_TOOL };
