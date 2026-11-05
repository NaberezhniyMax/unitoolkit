const {
  getAwaitingInput,
  clearAwaitingInput,
  setPendingAttachment,
} = require('../../utils/session');
const { isWithinSizeLimit } = require('../../utils/fileUtils');
const { FILE_TOO_LARGE_MESSAGE } = require('../../utils/messages');
const { guessSectionFromDocument } = require('../../utils/attachmentDetector');
const { suggestSectionForAttachment } = require('./attachmentSuggestionHandler');
const { allFileTools, deliverFileToTool } = require('./fileDelivery');
const { prepareCommandForFile } = require('../commands/mediaCommands');

// kind - вид сообщения Telegram (voice/audio/video/photo/sticker/document...): по нему слэш-команды
// выбирают нужный инструмент среди нескольких кандидатов (например /tomp3 - видео или голосовое).
async function handleIncomingFile(ctx, fileId, suggestedName, mimeType, fileSize, sectionKey, caption, kind = 'document') {
  // Если перед файлом была слэш-команда (/tomp3 и т.п.), она один раз выбирает инструмент и
  // выставляет ему ожидание файла - тогда ниже файл уходит прямо в него, а распознавание
  // вложения не срабатывает. Без команды ничего не меняется.
  if (await prepareCommandForFile(ctx, { fileId, fileName: suggestedName, mimeType, fileSize, sectionKey, caption, kind })) return;

  const awaiting = getAwaitingInput(ctx);
  const awaitingTool = awaiting ? allFileTools[awaiting.tool] : null;
  const toolWantsFile = Boolean(awaitingTool) && typeof awaitingTool.handleFileInput === 'function';

  if (!toolWantsFile) {
    // Ни один файловый инструмент не ждёт файл (в том числе - ждал текст, а пришёл файл):
    // сбрасываем неактуальное ожидание и обрабатываем файл как присланный "просто так".
    // Раньше в случае "ждал текст" файл молча терялся, а ожидание сбрасывалось без ответа.
    if (awaiting) clearAwaitingInput(ctx);

    if (!isWithinSizeLimit(fileSize)) {
      await ctx.reply(FILE_TOO_LARGE_MESSAGE);
      return;
    }

    // Запоминаем файл, чтобы переиспользовать его, когда пользователь выберет операцию
    // (см. pendingInputHook), и показываем раздел, который скорее всего ему нужен.
    setPendingAttachment(ctx, { fileId, fileName: suggestedName, mimeType, fileSize, sectionKey, kind });
    await suggestSectionForAttachment(ctx, sectionKey);
    return;
  }

  if (!isWithinSizeLimit(fileSize)) {
    await ctx.reply(FILE_TOO_LARGE_MESSAGE);
    return;
  }

  await deliverFileToTool(ctx, awaitingTool, {
    fileId,
    fileName: suggestedName,
    mimeType,
    fileSize,
    caption,
  });
}

function registerDocumentInputRouter(bot) {
  bot.on('document', async (ctx) => {
    const doc = ctx.message.document;
    const sectionKey = guessSectionFromDocument(doc.file_name, doc.mime_type);
    await handleIncomingFile(ctx, doc.file_id, doc.file_name, doc.mime_type, doc.file_size, sectionKey, ctx.message.caption, 'document');
  });

  bot.on('video', async (ctx) => {
    const video = ctx.message.video;
    await handleIncomingFile(ctx, video.file_id, video.file_name || `video-${Date.now()}.mp4`, video.mime_type, video.file_size, 'video', ctx.message.caption, 'video');
  });

  bot.on('video_note', async (ctx) => {
    // "Видео-кружки" (round video messages) — тот же mp4, просто без имени файла и
    // mime_type в объекте от Telegram. Обрабатываем их как обычное видео, чтобы все
    // инструменты раздела Video (конвертация, обрезка, сжатие и т.д.) работали одинаково.
    const videoNote = ctx.message.video_note;
    await handleIncomingFile(ctx, videoNote.file_id, `video-note-${Date.now()}.mp4`, 'video/mp4', videoNote.file_size, 'video', undefined, 'video_note');
  });

  bot.on('audio', async (ctx) => {
    const audio = ctx.message.audio;
    await handleIncomingFile(ctx, audio.file_id, audio.file_name || `audio-${Date.now()}.mp3`, audio.mime_type, audio.file_size, 'audio', ctx.message.caption, 'audio');
  });

  bot.on('voice', async (ctx) => {
    const voice = ctx.message.voice;
    await handleIncomingFile(ctx, voice.file_id, `voice-${Date.now()}.ogg`, voice.mime_type || 'audio/ogg', voice.file_size, 'audio', undefined, 'voice');
  });

  bot.on('photo', async (ctx) => {
    const photos = ctx.message.photo;
    const largest = photos[photos.length - 1];
    // Подпись к фото пробрасывается в инструмент (например Resize парсит из неё разрешение).
    await handleIncomingFile(ctx, largest.file_id, `photo-${Date.now()}.jpg`, 'image/jpeg', largest.file_size, 'images', ctx.message.caption, 'photo');
  });

  bot.on('sticker', async (ctx) => {
    const sticker = ctx.message.sticker;
    let ext = '.webp';
    if (sticker.is_video) ext = '.webm';
    else if (sticker.is_animated) ext = '.tgs';
    await handleIncomingFile(ctx, sticker.file_id, `sticker-${Date.now()}${ext}`, sticker.is_video ? 'video/webm' : 'image/webp', sticker.file_size || 0, 'images', undefined, 'sticker');
  });
}

module.exports = { registerDocumentInputRouter };
