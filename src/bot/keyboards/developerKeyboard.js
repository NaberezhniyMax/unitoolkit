const { Markup } = require('telegraf');

function getDeveloperMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔑 Hash Generator', 'dev:tool:hash')],
    [Markup.button.callback('🆔 UUID Generator', 'dev:tool:uuid')],
    [Markup.button.callback('🔐 Text Crypto', 'dev:tool:base64')],
    [Markup.button.callback('🔒 Password Generator', 'dev:tool:password')],
    [Markup.button.callback('🕒 Timestamp Converter', 'dev:tool:timestamp')],
    [Markup.button.callback('🔍 Regex Tester', 'dev:tool:regex')],
    [Markup.button.callback('🎫 JWT Decoder', 'dev:tool:jwt')],
    [Markup.button.callback('⬅ Назад', 'main:home')],
  ]);
}

module.exports = { getDeveloperMenuKeyboard };
