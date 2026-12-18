const { Markup } = require('telegraf');

function getDeveloperMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔑 Генератор хешей', 'dev:tool:hash')],
    [Markup.button.callback('🆔 Генератор UUID', 'dev:tool:uuid')],
    [Markup.button.callback('🔐 Кодирование текста (Base64)', 'dev:tool:base64')],
    [Markup.button.callback('🔒 Генератор паролей', 'dev:tool:password')],
    [Markup.button.callback('🕒 Конвертер времени (Unix)', 'dev:tool:timestamp')],
    [Markup.button.callback('🏛 Шифр Цезаря', 'dev:tool:caesar')],
    [Markup.button.callback('🎫 Расшифровка JWT', 'dev:tool:jwt')],
    [Markup.button.callback('🧬 Анализ кода (Code Insight)', 'dev:tool:codeInsight')],
    [Markup.button.callback('⬅ Назад', 'main:home')],
  ]);
}

module.exports = { getDeveloperMenuKeyboard };
