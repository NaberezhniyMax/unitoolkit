const {
  getSettingsMenuKeyboard,
  getSettingsBackKeyboard,
  getAutoDeleteKeyboard,
  getDisplaySettingsKeyboard,
} = require('../keyboards/settingsKeyboard');
const { SETTINGS_MENU_MESSAGE, IN_DEVELOPMENT_MESSAGE } = require('../../utils/messages');
const { clearAwaitingInput, ensureToolkitSession, getUserSettings } = require('../../utils/session');
const { renderMenu } = require('../../utils/navigation');
const { SETTINGS_CONTENT } = require('../../content/settingsContent');
const settingsTools = require('../tools/settings');
const { showAdminMenu } = require('./adminHandler');

function isAdmin(ctx) {
  const adminId = process.env.ADMIN_ID;
  return Boolean(adminId && ctx.from?.id && String(ctx.from.id) === String(adminId));
}

function escapeMarkdown(value) {
  return String(value || '').replace(/([_*`[])/g, '\\$1');
}

function formatDate(value) {
  if (!value) return 'неизвестно';
  return new Intl.DateTimeFormat('ru-RU', {
    year: 'numeric',
    month: 'long',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function getProfileText(ctx) {
  ensureToolkitSession(ctx);

  const user = ctx.from || {};
  const profile = ctx.session.profile;
  const fullName = escapeMarkdown([user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || 'не указано');
  const username = user.username ? `@${escapeMarkdown(user.username)}` : 'не указан';
  const language = escapeMarkdown(user.language_code || 'не указан');

  return [
    '👤 *Profile*',
    '',
    `Имя: *${fullName}*`,
    `Username: ${username}`,
    `ID: \`${user.id || 'неизвестно'}\``,
    `Язык Telegram: *${language}*`,
    '',
  ].join('\n');
}

function getAutoDeleteText(ctx) {
  const settings = getUserSettings(ctx).autoDelete;
  const targetLabels = {
    errors: 'ошибки',
    warnings: 'предупреждения',
    success: 'успешные ответы',
    info: 'информационные сообщения',
  };
  const enabledTargets = Object.entries(settings.targets)
    .filter(([, enabled]) => enabled)
    .map(([key]) => targetLabels[key])
    .join(', ') || 'ничего';

  return [
    '🧹 *Auto Delete*',
    '',
    'Автоудаление помогает не засорять чат техническими сообщениями.',
    '',
    `Статус: *${settings.enabled ? 'включено' : 'выключено'}*`,
    `Задержка: *${settings.delaySeconds} сек.*`,
    `Удалять: *${enabledTargets}*`,
    '',
    'По умолчанию предупреждения и ошибки удаляются через 5 секунд.',
    'Настройка хранится в сессии бота и сохраняется до очистки истории чата.',
  ].join('\n');
}

function getDisplayText(ctx) {
  const hiddenCount = getUserSettings(ctx).hiddenMainMenuItems.length;

  return [
    '👁 *Отображение*',
    '',
    'Выберите, какие пункты не показывать в главном меню.',
    '',
    `Сейчас скрыто пунктов: *${hiddenCount}*`,
    'Настройка хранится в сессии бота и сохраняется до очистки истории чата.',
    'Если вы не программист или не сисадмин то пункты как network или developer вам не понадобятся.',
    'Для этого их можно скрыть, чтобы не мешались в меню.',
  ].join('\n');
}

async function showSettingsMenu(ctx) {
  clearAwaitingInput(ctx);
  await renderMenu(ctx, SETTINGS_MENU_MESSAGE, {
    parse_mode: 'Markdown',
    ...getSettingsMenuKeyboard(isAdmin(ctx)),
  });
}

async function showAutoDelete(ctx) {
  await ctx.editMessageText(getAutoDeleteText(ctx), {
    parse_mode: 'Markdown',
    ...getAutoDeleteKeyboard(getUserSettings(ctx).autoDelete),
  });
}

async function showDisplay(ctx) {
  await ctx.editMessageText(getDisplayText(ctx), {
    parse_mode: 'Markdown',
    ...getDisplaySettingsKeyboard(getUserSettings(ctx).hiddenMainMenuItems),
  });
}

function registerSettingsHandlers(bot) {
  bot.action('main:settings', async (ctx) => {
    await ctx.answerCbQuery();
    await showSettingsMenu(ctx);
  });

  bot.action('settings:profile', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.editMessageText(getProfileText(ctx), {
      parse_mode: 'Markdown',
      ...getSettingsBackKeyboard(),
    });
  });

  bot.action('settings:auto_delete', async (ctx) => {
    await ctx.answerCbQuery();
    await showAutoDelete(ctx);
  });

  bot.action(/^settings:auto_delete:delay:(\d+)$/, async (ctx) => {
    const seconds = Number(ctx.match[1]);
    getUserSettings(ctx).autoDelete.delaySeconds = seconds;
    await ctx.answerCbQuery(`Удаление через ${seconds} сек.`);
    await showAutoDelete(ctx);
  });

  bot.action('settings:auto_delete:toggle', async (ctx) => {
    const autoDelete = getUserSettings(ctx).autoDelete;
    autoDelete.enabled = !autoDelete.enabled;
    await ctx.answerCbQuery(autoDelete.enabled ? 'Auto Delete включён' : 'Auto Delete выключен');
    await showAutoDelete(ctx);
  });

  bot.action(/^settings:auto_delete:target:(errors|warnings|success|info)$/, async (ctx) => {
    const key = ctx.match[1];
    const targets = getUserSettings(ctx).autoDelete.targets;
    targets[key] = !targets[key];
    await ctx.answerCbQuery(targets[key] ? 'Включено' : 'Выключено');
    await showAutoDelete(ctx);
  });

  bot.action('settings:display', async (ctx) => {
    await ctx.answerCbQuery();
    await showDisplay(ctx);
  });

  bot.action(/^settings:display:toggle:(developer|documents|network|utilities)$/, async (ctx) => {
    const itemId = ctx.match[1];
    const hiddenItems = getUserSettings(ctx).hiddenMainMenuItems;
    const index = hiddenItems.indexOf(itemId);

    if (index >= 0) {
      hiddenItems.splice(index, 1);
      await ctx.answerCbQuery('Пункт показан');
    } else {
      hiddenItems.push(itemId);
      await ctx.answerCbQuery('Пункт скрыт');
    }

    await showDisplay(ctx);
  });

  ['help', 'faq', 'changelog', 'terms_of_service', 'privacy_policy'].forEach((action) => {
    bot.action(`settings:${action}`, async (ctx) => {
      await ctx.answerCbQuery();
      await ctx.editMessageText(SETTINGS_CONTENT[action], {
        parse_mode: 'Markdown',
        ...getSettingsBackKeyboard(),
      });
    });
  });

  Object.values(settingsTools).forEach((tool) => {
    tool.registerActions(bot);
  });

  bot.action('settings:admin_panel', async (ctx) => {
    if (!isAdmin(ctx)) {
      await ctx.answerCbQuery(IN_DEVELOPMENT_MESSAGE, { show_alert: true });
      return;
    }

    await ctx.answerCbQuery();
    await showAdminMenu(ctx);
  });
}

module.exports = { registerSettingsHandlers };
