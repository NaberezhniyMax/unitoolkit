const { Markup } = require('telegraf');
const networkTools = require('../tools/network');
const { NETWORK_ITEMS } = require('../keyboards/networkKeyboard');
const { sanitizeForCodeSpan } = require('../tools/network/common/textSafety');
const {
  TYPE_LABELS,
  detectTarget,
  describeAccepted,
  describeExamples,
} = require('../tools/network/common/targetDetector');
const {
  setAwaitingInput,
  clearAwaitingInput,
  getPendingTarget,
  setPendingTarget,
  clearPendingTarget,
} = require('../../utils/session');
const { renderMenu } = require('../../utils/navigation');
const { isSectionEnabled } = require('../../utils/toolAvailability');
const { debugRoute } = require('../../utils/routingDebug');

const MAX_SHOWN_VALUE_LENGTH = 200;
const BUTTONS_PER_ROW = 2;

const LABEL_BY_KEY = Object.fromEntries(NETWORK_ITEMS.map(([label, key]) => [key, label]));

function shortValue(value) {
  const text = String(value);
  return sanitizeForCodeSpan(text.length > MAX_SHOWN_VALUE_LENGTH ? `${text.slice(0, MAX_SHOWN_VALUE_LENGTH)}…` : text);
}

function isAdmin(ctx) {
  const adminId = process.env.ADMIN_ID;
  return Boolean(adminId && ctx.from?.id && String(ctx.from.id) === String(adminId));
}

/** Админ мог отключить раздел Network - тогда подсказки с его инструментами не показываем. */
function isNetworkAvailableFor(ctx) {
  return isAdmin(ctx) || isSectionEnabled('network');
}

/** Ключи инструментов (в порядке меню Network), которые подходят для типа адреса. */
function getToolKeysForType(type) {
  return NETWORK_ITEMS
    .map(([, key]) => key)
    .filter((key) => networkTools[key]?.TARGET_INPUT?.suggestFor?.includes(type));
}

function buildTargetKeyboard(target) {
  const buttons = getToolKeysForType(target.type).map((key) => Markup.button.callback(LABEL_BY_KEY[key], `network:tool:${key}`));
  const rows = [];
  for (let i = 0; i < buttons.length; i += BUTTONS_PER_ROW) {
    rows.push(buttons.slice(i, i + BUTTONS_PER_ROW));
  }

  // Для ссылки можно "спуститься" на уровень хоста: ping/whois/DNS и т.д. работают с
  // доменом или IP, который стоит в этой ссылке.
  if (target.type === 'url') {
    const hostTarget = detectTarget(target.host, { lenientTld: true });
    if (hostTarget) {
      rows.push([Markup.button.callback(`🔎 Разобрать как ${TYPE_LABELS[hostTarget.type].nominative}: ${target.host.slice(0, 30)}`, 'target:asHost')]);
    }
  }

  rows.push([Markup.button.callback('🌐 Все инструменты раздела «Сеть»', 'network:home')]);
  return Markup.inlineKeyboard(rows);
}

function buildTargetMessage(target) {
  const intro = {
    ip: '🌐 Похоже, это IP-адрес',
    domain: '🌐 Похоже, это домен',
    url: '🔗 Похоже, это ссылка',
  }[target.type];
  return `${intro}: \`${shortValue(target.value)}\`\n\nВыберите, что с ним сделать:`;
}

/**
 * Показывает ТОЛЬКО те инструменты Network, которые умеют работать с присланным
 * адресом (IP / домен / URL), и запоминает адрес - при выборе инструмента он
 * подставится сам, без повторного ввода.
 * @param {import('telegraf').Context} ctx
 * @param {{ type: 'ip'|'domain'|'url', value: string, host: string }} target
 */
async function suggestToolsForTarget(ctx, target) {
  if (!isNetworkAvailableFor(ctx)) return;

  setPendingTarget(ctx, target);
  await ctx.reply(buildTargetMessage(target), {
    parse_mode: 'Markdown',
    ...buildTargetKeyboard(target),
  });
}

/** Запоминает адрес, который пользователь ввёл прямо в инструмент ("me" и т.п. не в счёт). */
function rememberTarget(ctx, target) {
  if (!target || target.type === 'keyword') return;
  setPendingTarget(ctx, target);
}

/**
 * Единый обработчик ошибок ввода для инструментов Network: сообщает, ЧТО именно прислал
 * пользователь и что принимает инструмент, и предлагает подходящие инструменты.
 * Ожидание ввода НЕ сбрасывается - можно сразу прислать правильное значение.
 * @param {import('telegraf').Context} ctx
 * @param {object} tool - модуль инструмента (с TOOL_NAME и TARGET_INPUT)
 * @param {{ reason: 'mismatch'|'invalid', detected?: object }} result
 */
async function replyTargetInputError(ctx, tool, result) {
  const label = LABEL_BY_KEY[tool.TOOL_NAME] || '🌐 Network';
  const { accepts } = tool.TARGET_INPUT;
  const accepted = describeAccepted(accepts);

  if (result.reason === 'mismatch') {
    const { detected } = result;
    // Запоминаем то, что прислал пользователь, чтобы кнопка ниже сразу показала для него инструменты.
    setPendingTarget(ctx, detected);

    await ctx.reply(
      `${label}\n\n⚠️ Этот инструмент принимает только ${accepted}, а вы прислали ${TYPE_LABELS[detected.type].accusative}: \`${shortValue(detected.value)}\`.\n\nПришлите ${accepted} ещё раз (например, ${describeExamples(accepts)}) или откройте инструменты для ${TYPE_LABELS[detected.type].forTools}.`,
      {
        parse_mode: 'Markdown',
        ...Markup.inlineKeyboard([
          [Markup.button.callback(`🧰 Инструменты для ${TYPE_LABELS[detected.type].forTools}`, 'target:menu')],
          [Markup.button.callback('⬅ Назад', 'network:home')],
        ]),
      },
    );
    return;
  }

  await ctx.reply(
    `${label}\n\n⚠️ Не похоже на ${accepted}. Пришлите, например: ${describeExamples(accepts)}.`,
    {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([[Markup.button.callback('⬅ Назад', 'network:home')]]),
    },
  );
}

/** Значение, которое получит инструмент: хост-ориентированные берут голый хост из ссылки. */
function inputForTool(tool, target) {
  return tool.TARGET_INPUT.inputMode === 'host' ? target.host : target.value;
}

/**
 * Запускает инструмент сразу на ранее присланном адресе, минуя шаг "отправьте адрес".
 * Перед запуском показывает, какой адрес использован, и даёт кнопку "ввести другой".
 */
async function runToolWithPendingTarget(ctx, tool, target, awaitingParams = {}) {
  clearAwaitingInput(ctx);
  await ctx.reply(`📎 Использую ранее присланный адрес: \`${shortValue(target.value)}\``, {
    parse_mode: 'Markdown',
    ...Markup.inlineKeyboard([[Markup.button.callback('✏️ Ввести другой', `network:fresh:${tool.TOOL_NAME}`)]]),
  });

  // Некоторые инструменты (порт-сканер, HTTP Tester...) смотрят на текущий шаг ожидания -
  // выставляем тот же шаг, что и при обычном вводе адреса.
  setAwaitingInput(ctx, tool.TOOL_NAME, tool.TARGET_INPUT.steps[0], awaitingParams);
  await tool.handleTextInput(ctx, inputForTool(tool, target));
}

function isCompatible(tool, target) {
  return Boolean(tool?.TARGET_INPUT) && tool.TARGET_INPUT.accepts.includes(target.type);
}

/**
 * ВАЖНО: вызывается ДО registerActions инструментов Network (см. networkHandler) -
 * обработчики действий Telegraf срабатывают в порядке регистрации, и именно так мы
 * перехватываем нажатие на инструмент, когда у пользователя уже есть присланный адрес.
 */
function registerNetworkTargetHandlers(bot) {
  // "✏️ Ввести другой": пропускаем подстановку и открываем инструмент как обычно.
  bot.action(/^network:fresh:(\w+)$/, async (ctx, next) => {
    clearPendingTarget(ctx);
    ctx.callbackQuery.data = `network:tool:${ctx.match[1]}`;
    return next();
  });

  // Нажатие на инструмент Network при наличии подходящего ранее присланного адреса
  bot.action(/^network:tool:(\w+)$/, async (ctx, next) => {
    const tool = networkTools[ctx.match[1]];
    const pending = getPendingTarget(ctx);

    let skipReason = null;
    if (!pending) skipReason = 'no-pending-target';
    else if (!tool?.TARGET_INPUT) skipReason = 'tool-has-no-TARGET_INPUT';
    else if (tool.TARGET_INPUT.skipDefaultEntry) skipReason = 'tool-skips-default-entry';
    else if (!isCompatible(tool, pending)) skipReason = `incompatible(${pending.type} not in ${tool.TARGET_INPUT.accepts})`;
    debugRoute(ctx, 'tool-click', { tool: ctx.match[1], reuse: !skipReason, skipReason });

    if (skipReason) {
      return next();
    }

    await ctx.answerCbQuery();
    await runToolWithPendingTarget(ctx, tool, pending);
    return undefined;
  });

  // Инструменты, у которых перед вводом адреса есть выбор кнопкой (метод в HTTP Tester):
  // подставляем адрес сразу после выбора.
  Object.values(networkTools).forEach((tool) => {
    (tool.TARGET_INPUT?.entryActions || []).forEach((entry) => {
      bot.action(entry.pattern, async (ctx, next) => {
        const pending = getPendingTarget(ctx);
        if (!pending || !isCompatible(tool, pending)) return next();

        await ctx.answerCbQuery();
        await runToolWithPendingTarget(ctx, tool, pending, entry.params(ctx.match));
        return undefined;
      });
    });
  });

  // Кнопка из сообщения об ошибке ввода: показать инструменты для того, что прислал пользователь
  bot.action('target:menu', async (ctx) => {
    await ctx.answerCbQuery();
    clearAwaitingInput(ctx);
    const pending = getPendingTarget(ctx);
    if (!pending) {
      await ctx.reply('⚠️ Адрес устарел. Пришлите IP, домен или ссылку ещё раз.');
      return;
    }
    await renderMenu(ctx, buildTargetMessage(pending), { parse_mode: 'Markdown', ...buildTargetKeyboard(pending) });
  });

  // "Разобрать как домен/IP": из ссылки берём хост и показываем инструменты для него
  bot.action('target:asHost', async (ctx) => {
    await ctx.answerCbQuery();
    const pending = getPendingTarget(ctx);
    const hostTarget = pending && detectTarget(pending.host, { lenientTld: true });
    if (!hostTarget) {
      await ctx.reply('⚠️ Адрес устарел. Пришлите IP, домен или ссылку ещё раз.');
      return;
    }
    setPendingTarget(ctx, hostTarget);
    await renderMenu(ctx, buildTargetMessage(hostTarget), { parse_mode: 'Markdown', ...buildTargetKeyboard(hostTarget) });
  });
}

module.exports = {
  registerNetworkTargetHandlers,
  suggestToolsForTarget,
  rememberTarget,
  replyTargetInputError,
  inputForTool,
  getToolKeysForType,
};
