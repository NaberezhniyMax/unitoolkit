const { getNetworkMenuKeyboard } = require('../keyboards/networkKeyboard');
const { NETWORK_MENU_MESSAGE } = require('../../utils/messages');
const { clearAwaitingInput } = require('../../utils/session');
const { renderMenu } = require('../../utils/navigation');
const networkTools = require('../tools/network');
const { registerNetworkTargetHandlers } = require('./networkTargetHandler');

function registerNetworkHandlers(bot) {
  bot.action('main:network', async (ctx) => {
    clearAwaitingInput(ctx);
    await ctx.answerCbQuery();
    await renderMenu(ctx, NETWORK_MENU_MESSAGE, {
      parse_mode: 'Markdown',
      ...getNetworkMenuKeyboard(),
    });
  });

  bot.action('network:home', async (ctx) => {
    clearAwaitingInput(ctx);
    await ctx.answerCbQuery();
    await renderMenu(ctx, NETWORK_MENU_MESSAGE, {
      parse_mode: 'Markdown',
      ...getNetworkMenuKeyboard(),
    });
  });

  // Перехват нажатий на инструменты (подстановка ранее присланного адреса) должен быть
  // зарегистрирован РАНЬШЕ самих инструментов - Telegraf вызывает обработчики по порядку.
  registerNetworkTargetHandlers(bot);

  Object.values(networkTools).forEach((tool) => {
    tool.registerActions(bot);
  });
}

module.exports = { registerNetworkHandlers };
