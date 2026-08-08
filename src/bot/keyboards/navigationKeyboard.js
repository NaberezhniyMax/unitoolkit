const { Markup } = require('telegraf');

function backOnly(backCallback) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('⬅ Назад', backCallback)],
  ]);
}

module.exports = { backOnly };
