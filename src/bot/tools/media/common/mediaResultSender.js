const path = require('path');
const { buildResultKeyboard } = require('./mediaUtils');

function getBackCallback(config) {
  return `main:${config.category}`;
}

// Telegram принимает как "photo" по факту только JPG/PNG (и WEBP с оговорками) —
// остальные форматы (BMP/TIFF/GIF и т.п.) нужно отправлять как document, иначе
// Bot API либо отклонит файл, либо молча перекодирует его.
const PHOTO_SENDABLE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png']);

// Аналогично для видео: как "video" нормально проигрываются только MP4/MOV —
// MKV/AVI Telegram часто не умеет стримить инлайн, поэтому шлём их документом.
// GIF — отдельный кейс, отправляется как animation (см. sendResult).
const VIDEO_SENDABLE_EXTENSIONS = new Set(['.mp4', '.mov']);

function resolveOutputAs(config, result) {
  if (typeof config.outputAs === 'function') return config.outputAs(result);
  if (config.outputAsByExtension) {
    const ext = path.extname(result.outputName || '').toLowerCase();

    if (config.mediaType === 'video') {
      if (ext === '.gif') return 'animation';
      return VIDEO_SENDABLE_EXTENSIONS.has(ext) ? 'video' : 'document';
    }

    return PHOTO_SENDABLE_EXTENSIONS.has(ext) ? 'photo' : 'document';
  }
  return config.outputAs;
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
    : `✅ Операция выполнена успешно.\n\nФайл: ${result.outputName}\n\nНажмите ⬅ Назад для возврата к списку операций.`;
  const options = {
    ...(caption ? { caption } : {}),
    ...buildResultKeyboard(getBackCallback(config)),
  };

  const outputAs = resolveOutputAs(config, result);

  if (outputAs === 'stickerBundle') {
    // Настоящий стикер (WEBP), затем PNG документом: документ сохраняет прозрачность и подходит для @Stickers.
    if (result.stickerPath) await ctx.replyWithSticker({ source: result.stickerPath });
    await ctx.replyWithDocument({ source: result.outputPath, filename: result.outputName }, options);
    return;
  }

  if (outputAs === 'photo') {
    await ctx.replyWithPhoto({ source: result.outputPath, filename: result.outputName }, options);
    return;
  }

  if (outputAs === 'audio') {
    await ctx.replyWithAudio({ source: result.outputPath, filename: result.outputName }, options);
    return;
  }

  if (outputAs === 'voice') {
    await ctx.replyWithVoice({ source: result.outputPath, filename: result.outputName }, options);
    return;
  }

  if (outputAs === 'videoNote') {
    // У video_note нет caption в Bot API — подпись и кнопки отправляем отдельным сообщением следом
    await ctx.replyWithVideoNote({ source: result.outputPath, filename: result.outputName });
    if (caption) {
      await ctx.reply(caption, buildResultKeyboard(getBackCallback(config)));
    }
    return;
  }

  if (outputAs === 'video') {
    await ctx.replyWithVideo({ source: result.outputPath, filename: result.outputName }, options);
    return;
  }

  if (outputAs === 'animation') {
    await ctx.replyWithAnimation({ source: result.outputPath, filename: result.outputName }, options);
    return;
  }

  await ctx.replyWithDocument({ source: result.outputPath, filename: result.outputName }, options);
}

module.exports = { sendResult, getBackCallback };
