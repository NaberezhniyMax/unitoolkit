/**
 * Единый способ показать результат инструмента и из кнопки меню (правим сообщение, по
 * которому нажали), и из слэш-команды (шлём новое сообщение и затем правим его же).
 * Так один и тот же код инструмента работает в обоих режимах.
 */
function createView(ctx, viaCommand = false) {
  let sent = null; // сообщение, созданное в режиме команды

  return {
    viaCommand,
    async show(text, extra = {}) {
      if (!viaCommand) {
        return ctx.editMessageText(text, extra);
      }
      if (!sent) {
        sent = await ctx.reply(text, extra);
        return sent;
      }
      return ctx.telegram.editMessageText(sent.chat.id, sent.message_id, undefined, text, extra);
    },
    /** В режиме команды убирает временное сообщение-статус (в режиме кнопки - ничего не делает). */
    async remove() {
      if (!viaCommand || !sent) return;
      await ctx.telegram.deleteMessage(sent.chat.id, sent.message_id).catch(() => {});
      sent = null;
    },
  };
}

module.exports = { createView };
