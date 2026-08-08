const { getMainMenuKeyboard } = require('../keyboards/mainMenuKeyboard');
const { WELCOME_MESSAGE } = require('../../utils/messages');
const { clearAwaitingInput, getUserSettings } = require('../../utils/session');

function registerStartCommand(bot) {
  bot.start((ctx) => {
    clearAwaitingInput(ctx);
    return ctx.reply(WELCOME_MESSAGE, {
      parse_mode: 'Markdown',
      ...getMainMenuKeyboard(getUserSettings(ctx).hiddenMainMenuItems),
    });
  });
}

module.exports = { registerStartCommand };
