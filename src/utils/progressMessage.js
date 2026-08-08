/**
 * Отправляет временный индикатор процесса (например "⏳ Processing...").
 * В отличие от autoDeleteMiddleware (который удаляет сообщения по таймеру),
 * этот индикатор удаляется сразу в момент готовности результата — см. deleteProcessingMessage.
 * @param {import('telegraf').Context} ctx
 * @param {string} [text]
 * @returns {Promise<import('telegraf').Types.Message|null>}
 */
async function sendProcessingMessage(ctx, text = '⏳ Processing...') {
  try {
    return await ctx.reply(text);
  } catch (err) {
    return null;
  }
}

/**
 * Удаляет ранее отправленный индикатор процесса. Безопасен к повторному вызову
 * и к ситуации, когда сообщение уже удалено (например, самим пользователем).
 * @param {import('telegraf').Context} ctx
 * @param {import('telegraf').Types.Message|null} message
 */
async function deleteProcessingMessage(ctx, message) {
  if (!message?.message_id) return;
  try {
    await ctx.telegram.deleteMessage(message.chat.id, message.message_id);
  } catch (err) {
    // Сообщение уже могло быть удалено — это не ошибка выполнения операции
  }
}

module.exports = { sendProcessingMessage, deleteProcessingMessage };
