const { Markup } = require('telegraf');

function getSecurityMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔐 Установить пароль', 'doc:tool:setPassword')],
    [Markup.button.callback('🔓 Снять пароль', 'doc:tool:removePassword')],
    [Markup.button.callback('⬅ Назад', 'documents:home')],
  ]);
}

module.exports = { getSecurityMenuKeyboard };
