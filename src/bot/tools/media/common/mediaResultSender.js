const { buildResultKeyboard } = require('./mediaUtils');

function getBackCallback(config) {
  return `main:${config.category}`;
}

/**
 * Отправляет результат обработки: текст (если result.text) либо файл нужного типа
 * (photo/audio/voice/videoNote/video/document) с подписью об успехе и кнопкой "Назад".
 */
async function sendResult(ctx, config, result) {
  if (result.text) {
    await ctx.reply(result.text, {
      parse_mode: 'Markdown',
      ...buildResultKeyboard(getBackCallback(config)),
    });
    return;
  }

  const caption = config.hideCaption
    ? null
    : `✅ Операция выполнена успешно.\n\nФайл: ${result.outputName}\n\nНажмите ⬅ Back для возврата к списку операций.`;
  const options = {
    ...(caption ? { caption } : {}),
    ...buildResultKeyboard(getBackCallback(config)),
  };

  if (config.outputAs === 'photo') {
    await ctx.replyWithPhoto({ source: result.outputPath, filename: result.outputName }, options);
    return;
  }

  if (config.outputAs === 'audio') {
    await ctx.replyWithAudio({ source: result.outputPath, filename: result.outputName }, options);
    return;
  }

  if (config.outputAs === 'voice') {
    await ctx.replyWithVoice({ source: result.outputPath, filename: result.outputName }, options);
    return;
  }

  if (config.outputAs === 'videoNote') {
    // У video_note нет caption в Bot API — подпись и кнопки отправляем отдельным сообщением следом
    await ctx.replyWithVideoNote({ source: result.outputPath, filename: result.outputName });
    if (caption) {
      await ctx.reply(caption, buildResultKeyboard(getBackCallback(config)));
    }
    return;
  }

  if (config.outputAs === 'video') {
    await ctx.replyWithVideo({ source: result.outputPath, filename: result.outputName }, options);
    return;
  }

  await ctx.replyWithDocument({ source: result.outputPath, filename: result.outputName }, options);
}

module.exports = { sendResult, getBackCallback };
