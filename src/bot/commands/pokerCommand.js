const { Markup } = require('telegraf');
const { webAppGameUrl } = require('../../web/botIntegration');
const { isGameEnabled } = require('../../utils/gameFlags');
const { isAdminCtx } = require('../../utils/admins');

// /poker - открывает Mini App сразу на экране покера. Текст без разметки: никаких пользовательских данных в нём нет.
function registerPokerCommand(bot) {
  bot.command('poker', async (ctx) => {
    if (!isAdminCtx(ctx) && !isGameEnabled('poker')) return ctx.reply('🚫 Покер временно отключён администратором.');
    const url = webAppGameUrl('poker');
    if (!url) return ctx.reply('♠️ Покер доступен в Mini App, но он пока не настроен администратором.');
    return ctx.reply('♠️ Покер (Texas Hold\'em): играйте с ботами или с друзьями.', Markup.inlineKeyboard([[Markup.button.webApp('♠️ Открыть покер', url)]]));
  });
}
module.exports = { registerPokerCommand };
