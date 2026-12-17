const { getMainMenuKeyboard } = require('../keyboards/mainMenuKeyboard');
const { WELCOME_MESSAGE } = require('../../utils/messages');
const { clearAwaitingInput, getUserSettings } = require('../../utils/session');
const { Markup } = require('telegraf');
const { openToolInChat, webAppRoomUrl } = require('../../web/botIntegration');

function registerStartCommand(bot) {
  bot.start(async (ctx) => {
    clearAwaitingInput(ctx);

    // Deep link из Mini App: https://t.me/<bot>?start=t_<toolId> открывает инструмент в чате.
    const payload = String(ctx.startPayload || ctx.payload || '').trim();
    if (/^t_[a-z0-9]{1,12}$/i.test(payload) && await openToolInChat(ctx, payload.slice(2))) return undefined;

    // Приглашение в комнату игры: https://t.me/<bot>?start=durak_КОД (ttt_КОД, bs_КОД) - отвечаем кнопкой, открывающей Mini App в комнате.
    const room = payload.match(/^(durak|ttt|bs|ck|poker)_([A-Za-z0-9]{4,8})$/i);
    if (room) {
      const url = webAppRoomUrl(`${room[1].toLowerCase()}_${room[2].toUpperCase()}`);
      if (url) {
        return ctx.reply(`🎮 Вас приглашают в комнату ${room[2].toUpperCase()}. Нажмите кнопку, чтобы войти.`, Markup.inlineKeyboard([[Markup.button.webApp('🎮 Открыть комнату', url)]]));
      }
    }

    return ctx.reply(WELCOME_MESSAGE, {
      parse_mode: 'Markdown',
      ...getMainMenuKeyboard(getUserSettings(ctx).hiddenMainMenuItems),
    });
  });
}

module.exports = { registerStartCommand };
