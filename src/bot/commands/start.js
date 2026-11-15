const { getMainMenuKeyboard } = require('../keyboards/mainMenuKeyboard');
const { WELCOME_MESSAGE } = require('../../utils/messages');
const { clearAwaitingInput, getUserSettings } = require('../../utils/session');
const { openToolInChat } = require('../../web/botIntegration');

function registerStartCommand(bot) {
  bot.start(async (ctx) => {
    clearAwaitingInput(ctx);

    // Deep link из Mini App: https://t.me/<bot>?start=t_<toolId> открывает инструмент в чате.
    const payload = String(ctx.startPayload || ctx.payload || '').trim();
    if (/^t_[a-z0-9]{1,12}$/i.test(payload) && await openToolInChat(ctx, payload.slice(2))) return undefined;

    return ctx.reply(WELCOME_MESSAGE, {
      parse_mode: 'Markdown',
      ...getMainMenuKeyboard(getUserSettings(ctx).hiddenMainMenuItems),
    });
  });
}

module.exports = { registerStartCommand };
