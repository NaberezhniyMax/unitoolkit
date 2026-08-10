const { getFunMenuKeyboard } = require('../keyboards/funKeyboard');
const { FUN_MENU_MESSAGE } = require('../../utils/messages');
const { clearAwaitingInput } = require('../../utils/session');
const { renderMenu } = require('../../utils/navigation');
const funTools = require('../tools/fun');

function registerFunHandlers(bot) {
  bot.action('main:fun', async (ctx) => {
    clearAwaitingInput(ctx);
    await ctx.answerCbQuery();
    await renderMenu(ctx, FUN_MENU_MESSAGE, {
      parse_mode: 'Markdown',
      ...getFunMenuKeyboard(),
    });
  });

  bot.action('fun:home', async (ctx) => {
    clearAwaitingInput(ctx);
    await ctx.answerCbQuery();
    await renderMenu(ctx, FUN_MENU_MESSAGE, {
      parse_mode: 'Markdown',
      ...getFunMenuKeyboard(),
    });
  });

  Object.values(funTools).forEach((tool) => {
    tool.registerActions(bot);
  });
}

module.exports = { registerFunHandlers };
