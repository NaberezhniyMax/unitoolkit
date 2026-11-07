const { guessSectionFromDocument } = require('./attachmentDetector');

/**
 * Разбирает сообщение Telegram с файлом в единое описание. Общая точка для документов, видео,
 * кружков, аудио, голосовых, фото и стикеров: используется и для только что присланного сообщения,
 * и для сообщения, на которое пользователь ответил командой или точкой.
 * @param {object} message - объект message из Telegram
 * @returns {{ fileId: string, fileName: string, mimeType: string, fileSize: number, sectionKey: string,
 *   caption?: string, kind: string }|null} null, если в сообщении нет файла
 */
function describeMessageFile(message) {
  if (!message) return null;
  const caption = message.caption;

  if (message.document) {
    const doc = message.document;
    return {
      fileId: doc.file_id,
      fileName: doc.file_name,
      mimeType: doc.mime_type,
      fileSize: doc.file_size,
      sectionKey: guessSectionFromDocument(doc.file_name, doc.mime_type),
      caption,
      kind: 'document',
    };
  }
  if (message.video) {
    const video = message.video;
    return {
      fileId: video.file_id,
      fileName: video.file_name || `video-${Date.now()}.mp4`,
      mimeType: video.mime_type,
      fileSize: video.file_size,
      sectionKey: 'video',
      caption,
      kind: 'video',
    };
  }
  if (message.video_note) {
    // "Видео-кружки" - тот же mp4, просто без имени файла и mime_type в объекте от Telegram.
    // Обрабатываем как обычное видео, чтобы все инструменты раздела Video работали одинаково.
    const note = message.video_note;
    return {
      fileId: note.file_id,
      fileName: `video-note-${Date.now()}.mp4`,
      mimeType: 'video/mp4',
      fileSize: note.file_size,
      sectionKey: 'video',
      kind: 'video_note',
    };
  }
  if (message.audio) {
    const audio = message.audio;
    return {
      fileId: audio.file_id,
      fileName: audio.file_name || `audio-${Date.now()}.mp3`,
      mimeType: audio.mime_type,
      fileSize: audio.file_size,
      sectionKey: 'audio',
      caption,
      kind: 'audio',
    };
  }
  if (message.voice) {
    const voice = message.voice;
    return {
      fileId: voice.file_id,
      fileName: `voice-${Date.now()}.ogg`,
      mimeType: voice.mime_type || 'audio/ogg',
      fileSize: voice.file_size,
      sectionKey: 'audio',
      kind: 'voice',
    };
  }
  if (message.photo && message.photo.length) {
    // Подпись к фото пробрасывается в инструмент (например Resize парсит из неё разрешение).
    const largest = message.photo[message.photo.length - 1];
    return {
      fileId: largest.file_id,
      fileName: `photo-${Date.now()}.jpg`,
      mimeType: 'image/jpeg',
      fileSize: largest.file_size,
      sectionKey: 'images',
      caption,
      kind: 'photo',
    };
  }
  if (message.sticker) {
    const sticker = message.sticker;
    let ext = '.webp';
    if (sticker.is_video) ext = '.webm';
    else if (sticker.is_animated) ext = '.tgs';
    return {
      fileId: sticker.file_id,
      fileName: `sticker-${Date.now()}${ext}`,
      mimeType: sticker.is_video ? 'video/webm' : 'image/webp',
      fileSize: sticker.file_size || 0,
      sectionKey: 'images',
      kind: 'sticker',
    };
  }
  return null;
}

module.exports = { describeMessageFile };
