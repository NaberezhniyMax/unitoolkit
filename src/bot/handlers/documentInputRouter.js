const path = require('path');
const documentsTools = require('../tools/documents');
const mediaTools = require('../tools/media');
const networkTools = require('../tools/network');
const funTools = require('../tools/fun');
const {
  getAwaitingInput,
  clearAwaitingInput,
  incrementProcessedFiles,
  setPendingAttachment,
} = require('../../utils/session');
const { downloadTelegramFile, createWorkDir, isWithinSizeLimit } = require('../../utils/fileUtils');
const { FILE_TOO_LARGE_MESSAGE, GENERIC_FILE_ERROR_MESSAGE } = require('../../utils/messages');
const { guessSectionFromDocument } = require('../../utils/attachmentDetector');
const { suggestSectionForAttachment } = require('./attachmentSuggestionHandler');

async function handleIncomingFile(ctx, fileId, suggestedName, mimeType, fileSize, sectionKey, caption) {
  const awaiting = getAwaitingInput(ctx);

  if (!awaiting) {
    // Ни один инструмент не запрашивал файл — пользователь прислал его "просто так".
    // Запоминаем файл, чтобы переиспользовать его, когда пользователь выберет операцию,
    // и показываем раздел, который скорее всего ему нужен.
    if (isWithinSizeLimit(fileSize)) {
      setPendingAttachment(ctx, { fileId, fileName: suggestedName, mimeType, fileSize, sectionKey });
    }
    await suggestSectionForAttachment(ctx, sectionKey);
    return;
  }

  const allFileTools = { ...documentsTools, ...mediaTools, ...networkTools, ...funTools };
  const tool = allFileTools[awaiting.tool];
  if (!tool || typeof tool.handleFileInput !== 'function') {
    clearAwaitingInput(ctx);
    return;
  }

  if (!isWithinSizeLimit(fileSize)) {
    await ctx.reply(FILE_TOO_LARGE_MESSAGE);
    return;
  }

  try {
    const workDir = await createWorkDir();
    const safeName = suggestedName || `file-${Date.now()}`;
    const localPath = path.join(workDir, safeName);
    await downloadTelegramFile(ctx, fileId, localPath);

    await tool.handleFileInput(ctx, {
      localPath,
      workDir,
      fileName: safeName,
      mimeType,
      fileSize,
      // Подпись к файлу (caption) — используется, например, Resize для выбора
      // разрешения без промежуточного шага с кнопками.
      caption,
    });
    incrementProcessedFiles(ctx);
  } catch (err) {
    console.error('Ошибка обработки входящего файла:', err);
    clearAwaitingInput(ctx);
    await ctx.reply(GENERIC_FILE_ERROR_MESSAGE);
  }
}

function registerDocumentInputRouter(bot) {
  bot.on('document', async (ctx) => {
    const doc = ctx.message.document;
    const sectionKey = guessSectionFromDocument(doc.file_name, doc.mime_type);
    await handleIncomingFile(ctx, doc.file_id, doc.file_name, doc.mime_type, doc.file_size, sectionKey, ctx.message.caption);
  });

  bot.on('video', async (ctx) => {
    const video = ctx.message.video;
    await handleIncomingFile(ctx, video.file_id, video.file_name || `video-${Date.now()}.mp4`, video.mime_type, video.file_size, 'video', ctx.message.caption);
  });

  bot.on('video_note', async (ctx) => {
    // "Видео-кружки" (round video messages) — тот же mp4, просто без имени файла и
    // mime_type в объекте от Telegram. Обрабатываем их как обычное видео, чтобы все
    // инструменты раздела Video (конвертация, обрезка, сжатие и т.д.) работали одинаково.
    const videoNote = ctx.message.video_note;
    await handleIncomingFile(ctx, videoNote.file_id, `video-note-${Date.now()}.mp4`, 'video/mp4', videoNote.file_size, 'video');
  });

  bot.on('audio', async (ctx) => {
    const audio = ctx.message.audio;
    await handleIncomingFile(ctx, audio.file_id, audio.file_name || `audio-${Date.now()}.mp3`, audio.mime_type, audio.file_size, 'audio', ctx.message.caption);
  });

  bot.on('voice', async (ctx) => {
    const voice = ctx.message.voice;
    await handleIncomingFile(ctx, voice.file_id, `voice-${Date.now()}.ogg`, voice.mime_type || 'audio/ogg', voice.file_size, 'audio');
  });

  bot.on('photo', async (ctx) => {
    const photos = ctx.message.photo;
    const largest = photos[photos.length - 1];
    // Подпись к фото пробрасывается в инструмент (например Resize парсит из неё разрешение).
    await handleIncomingFile(ctx, largest.file_id, `photo-${Date.now()}.jpg`, 'image/jpeg', largest.file_size, 'images', ctx.message.caption);
  });

  bot.on('sticker', async (ctx) => {
    const sticker = ctx.message.sticker;
    let ext = '.webp';
    if (sticker.is_video) ext = '.webm';
    else if (sticker.is_animated) ext = '.tgs';
    await handleIncomingFile(ctx, sticker.file_id, `sticker-${Date.now()}${ext}`, sticker.is_video ? 'video/webm' : 'image/webp', sticker.file_size || 0, 'images');
  });
}

module.exports = { registerDocumentInputRouter };
