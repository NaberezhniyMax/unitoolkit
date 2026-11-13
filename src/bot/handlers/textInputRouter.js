const developerTools = require('../tools/developer');
const documentsTools = require('../tools/documents');
const mediaTools = require('../tools/media');
const networkTools = require('../tools/network');
const funTools = require('../tools/fun');
const utilitiesTools = require('../tools/utilities');
const settingsTools = require('../tools/settings');
const { isTikTokLink, handleTextInput: handleTikTokLink } = require('../tools/utilities/tiktokDownloader');
const { isReelsLink, handleTextInput: handleReelsLink } = require('../tools/utilities/reelsDownloader');
const { detectTarget, validateTargetInput } = require('../tools/network/common/targetDetector');
const {
  suggestToolsForTarget,
  rememberTarget,
  replyTargetInputError,
  inputForTool,
} = require('./networkTargetHandler');
const { getAwaitingInput, clearAwaitingInput } = require('../../utils/session');
const { countOperation } = require('../../utils/operations');
const { debugRoute } = require('../../utils/routingDebug');

// Все реестры объединяются по уникальным ключам TOOL_NAME — один общий роутер
// текстового ввода обслуживает инструменты из любого раздела Toolkit.
const allTools = {
  ...developerTools, ...documentsTools, ...mediaTools, ...networkTools, ...funTools, ...utilitiesTools, ...settingsTools,
};

// Текстовые инструменты, чей завершённый запуск считается "операцией" пользователя
// (см. utils/operations.js). Игры, настройки и админка - не операции. TikTok и Reels
// засчитывают себя сами, после реальной отправки видео.
const SELF_COUNTING_TOOLS = new Set(['tiktokDownloader', 'reelsDownloader']);
const COUNTED_TOOL_NAMES = new Set([
  ...Object.keys(developerTools),
  ...Object.keys(documentsTools),
  ...Object.keys(networkTools),
  ...Object.keys(utilitiesTools),
].filter((name) => !SELF_COUNTING_TOOLS.has(name)));

/**
 * Отдаёт текст инструменту, который его ждёт. Для инструментов Network, у которых на
 * текущем шаге ждут адрес (TARGET_INPUT), ввод сначала проверяется ЗДЕСЬ, единым
 * обработчиком: IP не попадёт в инструмент для URL/домена (и наоборот), а мусор вроде
 * "-f" не дойдёт до системных утилит (ping, traceroute). При ошибке ожидание ввода
 * сохраняется - пользователь может сразу прислать правильное значение.
 */
async function dispatchToAwaitingTool(ctx, tool, awaiting, text) {
  const targetInput = tool.TARGET_INPUT;

  if (targetInput && targetInput.steps.includes(awaiting.step)) {
    const result = validateTargetInput(text, targetInput);
    debugRoute(ctx, 'text->tool', { tool: tool.TOOL_NAME, valid: result.ok, reason: result.reason, detected: result.detected?.type });
    if (!result.ok) {
      await replyTargetInputError(ctx, tool, result);
      return;
    }

    rememberTarget(ctx, result.target);
    await tool.handleTextInput(ctx, inputForTool(tool, result.target));
    return;
  }

  await tool.handleTextInput(ctx, text);
}

/**
 * Текст, который не ждёт ни один инструмент: распознаём ссылку на TikTok, Instagram Reels
 * или YouTube Shorts (скачиваем видео) либо IP / домен / URL (показываем только подходящие операции раздела Network).
 */
async function handleUnsolicitedText(ctx, text) {
  // Ссылку на TikTok можно прислать в любой момент, не заходя в Utilities →
  // TikTok Downloader вручную — бот сам распознаёт её и скачивает видео.
  if (isTikTokLink(text)) {
    await handleTikTokLink(ctx, text);
    return;
  }

  // То же для Instagram Reels и YouTube Shorts.
  if (isReelsLink(text)) {
    await handleReelsLink(ctx, text);
    return;
  }

  // В группах бот не реагирует на каждый упомянутый домен - только в личном чате.
  if (ctx.chat?.type !== 'private') return;

  const target = detectTarget(text);
  debugRoute(ctx, 'text->unsolicited', { detected: target ? target.type : null });
  if (target) {
    await suggestToolsForTarget(ctx, target);
  }
}

function registerTextInputRouter(bot) {
  bot.on('text', async (ctx) => {
    const text = ctx.message.text;
    const awaiting = getAwaitingInput(ctx);

    if (awaiting) {
      const tool = allTools[awaiting.tool];
      if (tool && typeof tool.handleTextInput === 'function') {
        await dispatchToAwaitingTool(ctx, tool, awaiting, text);

        // Инструмент сбросил ожидание - он выполнил работу (а при неверном вводе, многошаговом
        // сценарии или ошибке ожидание остаётся/ответ - предупреждение, и операция не считается).
        if (COUNTED_TOOL_NAMES.has(awaiting.tool) && !getAwaitingInput(ctx)) countOperation(ctx);
        return;
      }

      debugRoute(ctx, 'text->no-text-handler', { awaitingTool: awaiting.tool, known: Boolean(tool) });
      // Инструмент ждал файл (или уже не существует), а пришёл текст: сбрасываем ожидание
      // и разбираем сообщение как "просто присланное" - ссылка/адрес не пропадут молча.
      clearAwaitingInput(ctx);
    }

    await handleUnsolicitedText(ctx, text);
  });
}

module.exports = { registerTextInputRouter };
