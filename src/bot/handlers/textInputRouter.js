const developerTools = require('../tools/developer');
const documentsTools = require('../tools/documents');
const mediaTools = require('../tools/media');
const networkTools = require('../tools/network');
const funTools = require('../tools/fun');
const utilitiesTools = require('../tools/utilities');
const settingsTools = require('../tools/settings');
const { isTikTokLink, handleTextInput: handleTikTokLink } = require('../tools/utilities/tiktokDownloader');
const { getAwaitingInput, clearAwaitingInput } = require('../../utils/session');

// Все реестры объединяются по уникальным ключам TOOL_NAME — один общий роутер
// текстового ввода обслуживает инструменты из любого раздела Toolkit.
const allTools = {
  ...developerTools, ...documentsTools, ...mediaTools, ...networkTools, ...funTools, ...utilitiesTools, ...settingsTools,
};

function registerTextInputRouter(bot) {
  bot.on('text', async (ctx) => {
    const text = ctx.message.text;
    const awaiting = getAwaitingInput(ctx);

    if (!awaiting) {
      // Ссылку на TikTok можно прислать в любой момент, не заходя в Utilities →
      // TikTok Downloader вручную — бот сам распознаёт её и скачивает видео.
      if (isTikTokLink(text)) {
        await handleTikTokLink(ctx, text);
        return;
      }
      return; // Ни один инструмент не ждёт ввода — игнорируем сообщение
    }

    const tool = allTools[awaiting.tool];
    if (!tool || typeof tool.handleTextInput !== 'function') {
      clearAwaitingInput(ctx);
      return;
    }

    await tool.handleTextInput(ctx, text);
  });
}

module.exports = { registerTextInputRouter };
