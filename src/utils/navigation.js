const MEDIA_MESSAGE_KEYS = ['photo', 'video', 'audio', 'document', 'voice', 'video_note', 'animation', 'sticker'];

/**
 * true, если callback пришёл с сообщения-результата (фото/видео/аудио/документ и т.д.),
 * а не с обычного текстового меню.
 * @param {import('telegraf').Context} ctx
 */
function isResultMessage(ctx) {
  const message = ctx.callbackQuery?.message;
  if (!message) return false;
  return MEDIA_MESSAGE_KEYS.some((key) => message[key]);
}

/**
 * Показывает меню, пытаясь отредактировать текущее сообщение в текст. Telegram не
 * позволяет editMessageText для сообщений с медиа-контентом (фото/аудио/видео/документ) —
 * такие сообщения приходят от результатов Media/Documents/Fun инструментов.
 *
 * Раньше в этом случае старое сообщение с результатом удалялось, а меню отправлялось
 * на его место — из-за этого кнопка "⬅ Назад" после успешной операции не открывала меню
 * отдельно, а стирала сам результат (пользователь терял файл/фото из чата). Теперь для
 * сообщений-результатов меню всегда отправляется НОВЫМ сообщением без удаления старого —
 * результат остаётся в чате, а меню открывается рядом с ним.
 * @param {import('telegraf').Context} ctx
 * @param {string} text
 * @param {object} [extra]
 */
async function renderMenu(ctx, text, extra = {}) {
  if (isResultMessage(ctx)) {
    await ctx.reply(text, extra);
    return;
  }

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
