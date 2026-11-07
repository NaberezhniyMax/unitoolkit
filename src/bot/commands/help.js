const { Markup } = require('telegraf');
const { clearAwaitingInput } = require('../../utils/session');
const { SETTINGS_CONTENT } = require('../../content/settingsContent');
const { buildCommandsText } = require('../../content/commandsContent');

// Справку можно открыть из двух мест: командой /help (назад - в главное меню) и из Settings
// (назад - в Settings). Откуда пришли, запоминаем в callback, чтобы кнопки вели в нужное место.
const BACK_TARGETS = { home: 'main:home', settings: 'main:settings' };

function getHelpKeyboard(origin = 'home') {
  return Markup.inlineKeyboard([
    [Markup.button.callback('⌨️ Команды', `help:commands:${origin}`)],
    [Markup.button.callback('⬅ Назад', BACK_TARGETS[origin])],
  ]);
}

function getCommandsKeyboard(origin) {
  return Markup.inlineKeyboard([[Markup.button.callback('⬅ К справке', `help:page:${origin}`)]]);
}

function registerHelpCommand(bot) {
  bot.command('help', (ctx) => {
    clearAwaitingInput(ctx);
    return ctx.reply(SETTINGS_CONTENT.help, { parse_mode: 'Markdown', ...getHelpKeyboard('home') });
  });

  bot.action(/^help:commands:(home|settings)$/, async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.editMessageText(buildCommandsText(), { parse_mode: 'Markdown', ...getCommandsKeyboard(ctx.match[1]) });
  });

  bot.action(/^help:page:(home|settings)$/, async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.editMessageText(SETTINGS_CONTENT.help, { parse_mode: 'Markdown', ...getHelpKeyboard(ctx.match[1]) });
  });
}

module.exports = { registerHelpCommand, getHelpKeyboard };
