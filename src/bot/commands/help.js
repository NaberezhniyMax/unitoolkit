const { backOnly } = require('../keyboards/navigationKeyboard');
const { clearAwaitingInput } = require('../../utils/session');
const { SETTINGS_CONTENT } = require('../../content/settingsContent');

function registerHelpCommand(bot) {
  bot.command('help', (ctx) => {
    clearAwaitingInput(ctx);
    return ctx.reply(SETTINGS_CONTENT.help, {
      parse_mode: 'Markdown',
      ...backOnly('main:home'),
    });
  });
}

module.exports = { registerHelpCommand };
