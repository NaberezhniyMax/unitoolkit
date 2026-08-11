const { Markup } = require('telegraf');
const {
  getAdminMenuKeyboard,
  getAdminBackKeyboard,
  getAvailabilityKeyboard,
  getContentMenuKeyboard,
  getContentTypeKeyboard,
  getContentBackKeyboard,
} = require('../keyboards/adminKeyboard');
const { getAllUsers } = require('../../utils/userStore');
const { getRecentErrors, getErrorsCount, clearErrors } = require('../../utils/errorLogStore');
const { getRecentFeedback, getFeedbackCount } = require('../../utils/feedbackStore');
const { toggleSection } = require('../../utils/toolAvailability');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../utils/session');
const { CONTENT_DEFS, getList, addItems, removeItemAt, resetToDefaults } = require('../../utils/contentStore');

const BROADCAST_TOOL = 'adminBroadcast';
const CONTENT_TOOL = 'adminContent';
const USERS_SHOWN = 20;
const ERRORS_SHOWN = 10;
const FEEDBACK_SHOWN = 10;
const CONTENT_LIST_SHOWN = 50;
const BROADCAST_DELAY_MS = 40; // пауза между отправками, чтобы не упереться в лимиты Telegram

function isAdmin(ctx) {
  const adminId = process.env.ADMIN_ID;
  return Boolean(adminId && ctx.from?.id && String(ctx.from.id) === String(adminId));
}

function escapeMarkdown(value) {
  return String(value ?? '').replace(/([_*`[])/g, '\\$1');
}

function formatDate(iso) {
  if (!iso) return 'неизвестно';
  return new Intl.DateTimeFormat('ru-RU', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(new Date(iso));
}

async function showAdminMenu(ctx) {
  await ctx.editMessageText('🛠 *Admin Panel*\n\nВыберите раздел:', {
    parse_mode: 'Markdown',
    ...getAdminMenuKeyboard(),
  });
}

async function showUsers(ctx) {
  const users = getAllUsers();
  const sorted = [...users].sort((a, b) => new Date(b.lastSeenAt) - new Date(a.lastSeenAt));
  const top = sorted.slice(0, USERS_SHOWN);

  const lines = top.map((u) => {
    const name = escapeMarkdown([u.firstName, u.lastName].filter(Boolean).join(' ') || 'без имени');
    const username = u.username ? `@${escapeMarkdown(u.username)}` : '—';
    return `\`${u.id}\` ${name} (${username})\n   действий: ${u.actionsCount} · последний раз: ${formatDate(u.lastSeenAt)}`;
  });

  const text = [
    '👥 *Пользователи*',
    '',
    `Всего: *${users.length}*`,
    '',
    lines.length ? lines.join('\n\n') : '_Пока нет данных — статистика собирается по мере использования бота._',
    users.length > top.length ? `\n_...и ещё ${users.length - top.length}_` : '',
  ].join('\n');

  await ctx.editMessageText(text, { parse_mode: 'Markdown', ...getAdminBackKeyboard() });
}

async function showErrors(ctx) {
  const errors = getRecentErrors(ERRORS_SHOWN);
  const lines = errors.map((e) => `⚠️ ${formatDate(e.createdAt)}\n\`${escapeMarkdown(e.message).slice(0, 250)}\``);

  const text = [
    '🧾 *Error Logs*',
    '',
    `Всего записей: *${getErrorsCount()}*`,
    '',
    lines.length ? lines.join('\n\n') : '_Ошибок пока не было 🎉_',
  ].join('\n');

  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    ...Markup.inlineKeyboard([
      [Markup.button.callback('🗑 Очистить логи', 'admin:errors:clear')],
      [Markup.button.callback('⬅ Назад', 'settings:admin_panel')],
    ]),
  });
}

async function showAvailability(ctx) {
  const text = '🎛 *Доступность разделов*\n\nНажмите на раздел, чтобы включить/выключить его для всех пользователей. Вам, как администратору, разделы остаются доступны в любом случае.';
  await ctx.editMessageText(text, { parse_mode: 'Markdown', ...getAvailabilityKeyboard() });
}

async function showFeedback(ctx) {
  const items = getRecentFeedback(FEEDBACK_SHOWN);
  const lines = items.map((f) => {
    const who = f.username ? `@${escapeMarkdown(f.username)}` : (f.firstName ? escapeMarkdown(f.firstName) : `id ${f.userId}`);
    return `💬 *${who}* · ${formatDate(f.createdAt)}\n${escapeMarkdown(f.text)}`;
  });

  const text = [
    '📬 *Feedback*',
    '',
    `Всего отзывов: *${getFeedbackCount()}*`,
    '',
    lines.length ? lines.join('\n\n') : '_Отзывов пока нет._',
  ].join('\n');

  await ctx.editMessageText(text, { parse_mode: 'Markdown', ...getAdminBackKeyboard() });
}

async function startBroadcast(ctx) {
  setAwaitingInput(ctx, BROADCAST_TOOL, 'awaitText', {});
  await ctx.editMessageText('📢 *Broadcast*\n\n✏️ Отправьте сообщение, которое нужно разослать всем пользователям бота:', {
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

  await ctx.editMessageText(`⏳ Рассылаю сообщение ${users.length} пользователям...`, { parse_mode: 'Markdown' });

  for (const user of users) {
    try {
      await ctx.telegram.sendMessage(user.id, text);
      sent += 1;
    } catch (err) {
      failed += 1; // пользователь заблокировал бота или другая недоставка — пропускаем
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, BROADCAST_DELAY_MS));
  }

  await ctx.reply(`📢 Рассылка завершена.\n\n✅ Доставлено: ${sent}\n❌ Не доставлено:(блок бота или др.) ${failed}`, {
    ...getAdminBackKeyboard(),
  });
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

  bot.action('admin:users', guarded(showUsers));
  bot.action('admin:errors', guarded(showErrors));
  bot.action('admin:errors:clear', guarded(async (ctx) => {
    clearErrors();
    await showErrors(ctx);
  }));
  bot.action('admin:availability', guarded(showAvailability));
  bot.action(/^admin:availability:toggle:(\w+)$/, guarded(async (ctx) => {
    toggleSection(ctx.match[1]);
    await showAvailability(ctx);
  }));
  bot.action('admin:feedback', guarded(showFeedback));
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
};
