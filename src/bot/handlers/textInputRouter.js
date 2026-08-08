const developerTools = require('../tools/developer');
const documentsTools = require('../tools/documents');
const mediaTools = require('../tools/media');
const networkTools = require('../tools/network');
const { getAwaitingInput, clearAwaitingInput } = require('../../utils/session');

// Все реестры объединяются по уникальным ключам TOOL_NAME — один общий роутер
// текстового ввода обслуживает инструменты из любого раздела Toolkit.
const allTools = { ...developerTools, ...documentsTools, ...mediaTools, ...networkTools };

function registerTextInputRouter(bot) {
  bot.on('text', async (ctx) => {
    const awaiting = getAwaitingInput(ctx);
    if (!awaiting) return; // Ни один инструмент не ждёт ввода — игнорируем сообщение

    const tool = allTools[awaiting.tool];
    if (!tool || typeof tool.handleTextInput !== 'function') {
      clearAwaitingInput(ctx);
      return;
    }

    await tool.handleTextInput(ctx, ctx.message.text);
  });
}

module.exports = { registerTextInputRouter };
