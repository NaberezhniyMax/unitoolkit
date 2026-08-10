const { Markup } = require('telegraf');

/**
 * Редактирует сообщение бота по сохранённому message_id. Используется играми,
 * где ход пользователя приходит текстом (а не callback), поэтому ctx.editMessageText
 * недоступен — у него нет ctx.callbackQuery, из которого Telegraf обычно берёт message_id.
 */
async function editGameMessage(ctx, messageId, text, extra = {}) {
  try {
    await ctx.telegram.editMessageText(ctx.chat.id, messageId, undefined, text, {
      parse_mode: 'Markdown',
      ...extra,
    });
  } catch (err) {
    // Telegram бросает ошибку, если новый текст совпадает со старым — это не баг, игнорируем.
    const description = err?.description || err?.message || '';
    if (!description.includes('message is not modified')) {
      throw err;
    }
  }
}

/** Удаляет входящее сообщение пользователя (его ход), чтобы диалог оставался в одном сообщении. */
async function deleteUserMessage(ctx) {
  try {
    await ctx.deleteMessage();
  } catch (err) {
    // У бота может не быть прав на удаление в этом чате (например, в группе) — не критично.
  }
}

function gameOverKeyboard(replayCallback) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔁 Играть снова', replayCallback)],
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

module.exports = { editGameMessage, deleteUserMessage, gameOverKeyboard, randomInt };
