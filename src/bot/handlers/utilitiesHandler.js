const { getUtilitiesMenuKeyboard } = require('../keyboards/utilitiesKeyboard');
const { UTILITIES_MENU_MESSAGE } = require('../../utils/messages');
const { clearAwaitingInput } = require('../../utils/session');
const { renderMenu } = require('../../utils/navigation');
const utilitiesTools = require('../tools/utilities');

function registerUtilitiesHandlers(bot) {
  bot.action('main:utilities', async (ctx) => {
    clearAwaitingInput(ctx);
    await ctx.answerCbQuery();
    await renderMenu(ctx, UTILITIES_MENU_MESSAGE, {
      parse_mode: 'Markdown',
      ...getUtilitiesMenuKeyboard(),
    });
  });

  Object.values(utilitiesTools).forEach((tool) => {
    tool.registerActions(bot);
  });
}

module.exports = { registerUtilitiesHandlers };
