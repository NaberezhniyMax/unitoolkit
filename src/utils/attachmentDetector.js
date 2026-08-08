const VIDEO_EXTENSIONS = ['mp4', 'mov', 'avi', 'mkv', 'webm', '3gp', 'm4v'];
const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'flac', 'aac', 'opus'];
const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'];
const PDF_EXTENSIONS = ['pdf'];
const WORD_EXTENSIONS = ['doc', 'docx'];
const EXCEL_EXTENSIONS = ['xlsx', 'xls', 'csv'];

function getExtension(fileName = '') {
  const parts = fileName.toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() : '';
}

/**
 * Определяет, к какому разделу Toolkit относится присланный файл-документ (generic upload).
 * Для video/audio/voice/photo тип уже известен из самого типа сообщения Telegram —
 * эта функция нужна только для сообщений типа `document`, где формат неочевиден.
 * @param {string} fileName
 * @param {string} mimeType
 * @returns {'video'|'audio'|'images'|'documentsPdf'|'documentsConvert'|'documentsExcel'|'documents'}
 */
function guessSectionFromDocument(fileName = '', mimeType = '') {
  const ext = getExtension(fileName);
  const mime = String(mimeType || '');

  if (mime.startsWith('video/') || VIDEO_EXTENSIONS.includes(ext)) return 'video';
  if (mime.startsWith('audio/') || AUDIO_EXTENSIONS.includes(ext)) return 'audio';
  if (mime.startsWith('image/') || IMAGE_EXTENSIONS.includes(ext)) return 'images';
  if (mime === 'application/pdf' || PDF_EXTENSIONS.includes(ext)) return 'documentsPdf';
  if (WORD_EXTENSIONS.includes(ext)) return 'documentsConvert';
  if (EXCEL_EXTENSIONS.includes(ext)) return 'documentsExcel';
  return 'documents';
}

module.exports = { guessSectionFromDocument };
