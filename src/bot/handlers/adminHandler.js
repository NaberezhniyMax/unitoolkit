const { Markup } = require('telegraf');
const { isAdminCtx } = require('../../utils/admins');
const {
  getAdminMenuKeyboard,
  getAdminBackKeyboard,
  getAvailabilityKeyboard,
  getContentMenuKeyboard,
  getContentTypeKeyboard,
  getContentBackKeyboard,
} = require('../keyboards/adminKeyboard');
const { getAllUsers, setBotBlocked } = require('../../utils/userStore');
const adminUsers = require('./adminUsers');
const adminErrors = require('./adminErrors');
const adminFeedback = require('./adminFeedback');
const adminPayments = require('./adminPayments');
const adminAvailability = require('./adminAvailability');
const { toggleSection } = require('../../utils/toolAvailability');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../utils/session');
const { CONTENT_DEFS, getList, addItems, removeItemAt } = require('../../utils/contentStore');

const BROADCAST_TOOL = 'adminBroadcast';
const CONTENT_TOOL = 'adminContent';
const CONTENT_LIST_SHOWN = 50;
const BROADCAST_DELAY_MS = 40; // пауза между отправками, чтобы не упереться в лимиты Telegram

function isAdmin(ctx) {
  return isAdminCtx(ctx);
}

function escapeMarkdown(value) {
  return String(value ?? '').replace(/([_*`[])/g, '\\$1');
}

async function showAdminMenu(ctx) {
  await ctx.editMessageText('🛠 *Панель администратора*\n\nВыберите раздел:', {
    parse_mode: 'Markdown',
    ...getAdminMenuKeyboard(),
  });
}

async function showAvailability(ctx) {
  const text = '🎛 *Доступность разделов и функций*\n\nКнопка с названием включает/выключает раздел целиком, «⚙» открывает список его функций - каждую можно отключить отдельно. Вам, как администратору, всё остаётся доступно в любом случае.';
  await ctx.editMessageText(text, { parse_mode: 'Markdown', ...getAvailabilityKeyboard() });
}

async function startBroadcast(ctx) {
  setAwaitingInput(ctx, BROADCAST_TOOL, 'awaitText', {});
  await ctx.editMessageText('📢 *Рассылка*\n\n✏️ Отправьте сообщение, которое нужно разослать всем пользователям бота:', {
    parse_mode: 'Markdown',
    ...getAdminBackKeyboard(),
  });
}

async function handleBroadcastText(ctx, text) {
  const value = String(text || '').trim();

  if (!value) {
    await ctx.reply('⚠️ Сообщение не может быть пустым.', { ...getAdminBackKeyboard() });
    return;
  }

  setAwaitingInput(ctx, BROADCAST_TOOL, 'awaitConfirm', { text: value });
  await ctx.reply(`📢 *Предпросмотр рассылки:*\n\n${value}\n\nОтправить всем пользователям?`, {
    parse_mode: 'Markdown',
    ...Markup.inlineKeyboard([[
      Markup.button.callback('✅ Отправить', 'admin:broadcast:confirm'),
      Markup.button.callback('❌ Отмена', 'settings:admin_panel'),
    ]]),
  });
}

async function confirmBroadcast(ctx) {
  const awaiting = getAwaitingInput(ctx);
  if (!awaiting || awaiting.tool !== BROADCAST_TOOL || awaiting.step !== 'awaitConfirm') return;

  const { text } = awaiting.params;
  clearAwaitingInput(ctx);

  const users = getAllUsers();
  let sent = 0;
  let failed = 0;
  let newlyBlocked = 0;

  await ctx.editMessageText(`⏳ Рассылаю сообщение ${users.length} пользователям...`, { parse_mode: 'Markdown' });

  for (const user of users) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await sendWithRetry(ctx, user.id, text);
      sent += 1;
      if (user.blockedBot) setBotBlocked(user.id, false); // снова доступен - снимаем отметку
    } catch (err) {
      failed += 1;
      // 403 = пользователь заблокировал бота (или удалил аккаунт): фиксируем, чтобы
      // отметить его в списке пользователей админ-панели.
      if (err?.response?.error_code === 403) {
        if (!user.blockedBot) newlyBlocked += 1;
        setBotBlocked(user.id, true);
      }
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, BROADCAST_DELAY_MS));
  }

  const blockedTotal = getAllUsers().filter((u) => u.blockedBot).length;
  await ctx.reply([
    '📢 Рассылка завершена.',
    '',
    `✅ Доставлено: ${sent}`,
    `❌ Не доставлено: ${failed}`,
    `🚫 Заблокировали бота: ${blockedTotal}${newlyBlocked ? ` (новых: ${newlyBlocked})` : ''}`,
  ].join('\n'), {
    ...getAdminBackKeyboard(),
  });
}

/** Отправка с одним повтором при лимите Telegram (429 retry_after). */
async function sendWithRetry(ctx, chatId, text) {
  try {
    return await ctx.telegram.sendMessage(chatId, text);
  } catch (err) {
    const retryAfter = err?.response?.parameters?.retry_after;
    if (err?.response?.error_code === 429 && retryAfter) {
      await new Promise((resolve) => setTimeout(resolve, (retryAfter + 1) * 1000));
      return ctx.telegram.sendMessage(chatId, text);
    }
    throw err;
  }
}

async function showContentMenu(ctx) {
  const text = '📚 *Контент игр*\n\nСловари, из которых бот берёт вопросы/слова/города для игр. Правки применяются сразу, без перезапуска бота.';
  await ctx.editMessageText(text, { parse_mode: 'Markdown', ...getContentMenuKeyboard() });
}

function contentDef(key) {
  return CONTENT_DEFS[key];
}

async function showContentType(ctx, key) {
  const def = contentDef(key);
  if (!def) {
    await showContentMenu(ctx);
    return;
  }

  const items = getList(key);
  const text = [
    `📚 *${escapeMarkdown(def.label)}*`,
    '',
    `Игра: ${escapeMarkdown(def.gameLabel)}`,
    `Всего записей: *${items.length}*`,
  ].join('\n');

  await ctx.editMessageText(text, { parse_mode: 'Markdown', ...getContentTypeKeyboard(key) });
}

async function showContentList(ctx, key) {
  const def = contentDef(key);
  if (!def) {
    await showContentMenu(ctx);
    return;
  }

  const items = getList(key);
  const top = items.slice(0, CONTENT_LIST_SHOWN);
  const lines = top.map((item, i) => `${i + 1}. ${escapeMarkdown(item)}`);

  const text = [
    `📄 *${escapeMarkdown(def.label)}*`,
    '',
    lines.length ? lines.join('\n') : '_Список пуст._',
    items.length > top.length ? `\n_...и ещё ${items.length - top.length}_` : '',
  ].join('\n');

  await ctx.editMessageText(text, { parse_mode: 'Markdown', ...getContentBackKeyboard(key) });
}

async function startContentAdd(ctx, key) {
  const def = contentDef(key);
  if (!def) return;

  setAwaitingInput(ctx, CONTENT_TOOL, 'awaitAdd', { key });
  await ctx.editMessageText(
    `➕ *${escapeMarkdown(def.label)}*\n\nОтправьте новую запись. Можно несколько сразу — каждая с новой строки.`,
    { parse_mode: 'Markdown', ...getContentBackKeyboard(key) },
  );
}

async function startContentRemove(ctx, key) {
  const def = contentDef(key);
  if (!def) return;

  setAwaitingInput(ctx, CONTENT_TOOL, 'awaitRemove', { key });
  await ctx.editMessageText(
    `➖ *${escapeMarkdown(def.label)}*\n\nОтправьте номер записи для удаления (посмотреть номера — «📄 Показать список»).`,
    { parse_mode: 'Markdown', ...getContentBackKeyboard(key) },
  );
}

/** Делегируется из tools/settings/adminContent.js — textInputRouter находит обработчик по TOOL_NAME. */
async function handleContentText(ctx, text) {
  const awaiting = getAwaitingInput(ctx);
  if (!awaiting || awaiting.tool !== CONTENT_TOOL) return;

  const { key } = awaiting.params;
  const def = contentDef(key);
  if (!def) {
    clearAwaitingInput(ctx);
    return;
  }

  if (awaiting.step === 'awaitAdd') {
    const lines = String(text || '').split('\n').map((line) => line.trim()).filter(Boolean);

    if (!lines.length) {
      await ctx.reply('⚠️ Пустое сообщение — отправьте хотя бы одну строку.', getContentBackKeyboard(key));
      return;
    }

    const { items, added } = addItems(key, lines);
    clearAwaitingInput(ctx);
    await ctx.reply(
      `✅ Добавлено: *${added.length}* из ${lines.length}.\nВсего теперь: *${items.length}*.`,
      { parse_mode: 'Markdown', ...getContentBackKeyboard(key) },
    );
    return;
  }

  if (awaiting.step === 'awaitRemove') {
    const index = Number.parseInt(String(text).trim(), 10);
    const items = getList(key);

    if (!Number.isFinite(index) || index < 1 || index > items.length) {
      await ctx.reply(
        `⚠️ Введите номер от 1 до ${items.length} (см. «📄 Показать список»).`,
        getContentBackKeyboard(key),
      );
      return;
    }

    const { removed, items: updated } = removeItemAt(key, index - 1);
    clearAwaitingInput(ctx);
    await ctx.reply(
      `🗑 Удалено: *${escapeMarkdown(removed)}*.\nОсталось: *${updated.length}*.`,
      { parse_mode: 'Markdown', ...getContentBackKeyboard(key) },
    );
    return;
  }

  clearAwaitingInput(ctx);
}

function registerAdminHandlers(bot) {
  function guarded(handler) {
    return async (ctx) => {
      if (!isAdmin(ctx)) {
        await ctx.answerCbQuery('Недоступно', { show_alert: true });
        return;
      }
      await ctx.answerCbQuery();
      await handler(ctx);
    };
  }

  bot.action('admin:noop', async (ctx) => {
    await ctx.answerCbQuery();
  });

  // Пользователи, журнал ошибок, отзывы и оплаты - в отдельных модулях (adminUsers/adminErrors/adminFeedback/adminPayments).
  adminUsers.register(bot, guarded);
  adminErrors.register(bot, guarded);
  adminFeedback.register(bot, guarded);
  adminPayments.register(bot, guarded);
  adminAvailability.register(bot, guarded);

  bot.action('admin:availability', guarded(showAvailability));
  bot.action(/^admin:availability:toggle:(\w+)$/, guarded(async (ctx) => {
    toggleSection(ctx.match[1]);
    await showAvailability(ctx);
  }));
  bot.action('admin:broadcast', guarded(startBroadcast));
  bot.action('admin:broadcast:confirm', guarded(confirmBroadcast));

  bot.action('admin:content', guarded(showContentMenu));
  bot.action(/^admin:content:(\w+)$/, guarded(async (ctx) => {
    await showContentType(ctx, ctx.match[1]);
  }));
  bot.action(/^admin:content:(\w+):list$/, guarded(async (ctx) => {
    await showContentList(ctx, ctx.match[1]);
  }));
  bot.action(/^admin:content:(\w+):add$/, guarded(async (ctx) => {
    await startContentAdd(ctx, ctx.match[1]);
  }));
  bot.action(/^admin:content:(\w+):remove$/, guarded(async (ctx) => {
    await startContentRemove(ctx, ctx.match[1]);
  }));
}

module.exports = {
  registerAdminHandlers,
  showAdminMenu,
  isAdmin,
  handleBroadcastText,
  BROADCAST_TOOL,
  handleContentText,
  CONTENT_TOOL,
  handleErrorSearchText: adminErrors.handleSearchText,
  ERROR_SEARCH_TOOL: adminErrors.SEARCH_TOOL,
  handleFeedbackReplyText: adminFeedback.handleReplyText,
  FEEDBACK_REPLY_TOOL: adminFeedback.REPLY_TOOL,
  handlePaymentMessageText: adminPayments.handleMessageText,
  PAYMENT_REPLY_TOOL: adminPayments.REPLY_TOOL,
};
