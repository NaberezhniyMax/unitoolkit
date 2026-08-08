/**
 * Показывает меню, пытаясь отредактировать текущее сообщение в текст. Telegram не
 * позволяет editMessageText для сообщений с медиа-контентом (фото/аудио/видео/документ) —
 * такие сообщения приходят от результатов Media/Documents инструментов. Раньше нажатие
 * "⬅ Назад" на таком результате падало необработанной ошибкой и не показывало меню.
 * Теперь при неудаче редактирования старое сообщение удаляется, а меню отправляется
 * новым сообщением — так кнопка "Назад" всегда приводит к меню, а не к ошибке.
 * @param {import('telegraf').Context} ctx
 * @param {string} text
 * @param {object} [extra]
 */
async function renderMenu(ctx, text, extra = {}) {
  try {
    await ctx.editMessageText(text, extra);
  } catch (err) {
    if (err?.description?.includes('message is not modified')) return;

    try {
      await ctx.deleteMessage();
    } catch (deleteErr) {
      // Сообщение могло быть уже недоступно для удаления (например, старше 48 часов) — игнорируем
    }

    await ctx.reply(text, extra);
  }
}

module.exports = { renderMenu };
