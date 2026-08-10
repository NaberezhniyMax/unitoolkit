const { getMainMenuKeyboard } = require('../keyboards/mainMenuKeyboard');
const { getDeveloperMenuKeyboard } = require('../keyboards/developerKeyboard');
const { WELCOME_MESSAGE, DEVELOPER_MENU_MESSAGE, IN_DEVELOPMENT_MESSAGE } = require('../../utils/messages');
const { clearAwaitingInput, getUserSettings } = require('../../utils/session');
const { renderMenu } = require('../../utils/navigation');

// Разделы, которые пока не реализованы — по ТЗ им запрещено выдавать что-либо, кроме заглушки.
// Documents, Network, Fun и Utilities больше не заглушки — их открытие регистрируется
// в documentsHandler.js / networkHandler.js / funHandler.js / utilitiesHandler.js
const STUB_SECTIONS = [];

function registerMainMenuHandlers(bot) {
  bot.action('main:home', async (ctx) => {
    clearAwaitingInput(ctx);
    await ctx.answerCbQuery();
    await renderMenu(ctx, WELCOME_MESSAGE, {
      parse_mode: 'Markdown',
      ...getMainMenuKeyboard(getUserSettings(ctx).hiddenMainMenuItems),
    });
  });

  bot.action('main:developer', async (ctx) => {
    clearAwaitingInput(ctx);
    await ctx.answerCbQuery();
    await renderMenu(ctx, DEVELOPER_MENU_MESSAGE, {
      parse_mode: 'Markdown',
      ...getDeveloperMenuKeyboard(),
    });
  });

  STUB_SECTIONS.forEach((section) => {
    bot.action(`main:${section}`, async (ctx) => {
      await ctx.answerCbQuery(IN_DEVELOPMENT_MESSAGE, { show_alert: true });
    });
  });
}

module.exports = { registerMainMenuHandlers };
