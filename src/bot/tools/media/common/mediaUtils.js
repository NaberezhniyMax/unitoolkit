const path = require('path');
const { Markup } = require('telegraf');
const { cleanupWorkDir, formatBytes } = require('../../../../utils/fileUtils');

const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v'];
const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.ogg', '.oga', '.m4a', '.aac', '.flac', '.opus'];
const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];
const STICKER_EXTENSIONS = ['.webp', '.webm', '.tgs'];

function getExtension(fileName) {
  return path.extname(fileName || '').toLowerCase();
}

function isSupportedFile(file, mediaType) {
  const ext = getExtension(file.fileName);
  const mime = String(file.mimeType || '').toLowerCase();

  if (mediaType === 'video') return mime.startsWith('video/') || VIDEO_EXTENSIONS.includes(ext);
  if (mediaType === 'audio') return mime.startsWith('audio/') || AUDIO_EXTENSIONS.includes(ext);
  if (mediaType === 'image') return mime.startsWith('image/') || IMAGE_EXTENSIONS.includes(ext);
  if (mediaType === 'sticker') return STICKER_EXTENSIONS.includes(ext) || mime.startsWith('image/webp') || mime.startsWith('video/webm');
  return false;
}

function formatSupportedFormats(mediaType) {
  if (mediaType === 'video') return 'MP4, MOV, MKV, WEBM, AVI';
  if (mediaType === 'audio') return 'MP3, WAV, OGG, M4A, AAC, FLAC, OPUS';
  if (mediaType === 'sticker') return 'WEBP (статичный), WEBM (видео-стикер). Анимированные не поддерживаются';
  return 'JPG, JPEG, PNG, WEBP';
}

function buildBackKeyboard(backCallback) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('⬅ Назад', backCallback)],
  ]);
}

function buildResultKeyboard(backCallback) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('⬅ Назад', backCallback)],
  ]);
}

function safeOutputName(baseName, extension) {
  const cleanBase = String(baseName || 'result')
    .replace(/\.[^.]+$/, '')
    .replace(/[^\w.-]+/g, '-')
    .slice(0, 48) || 'result';
  return `${cleanBase}-${Date.now()}${extension}`;
}

async function cleanupFiles(files) {
  const dirs = [...new Set(files.map((file) => file.workDir).filter(Boolean))];
  await Promise.all(dirs.map((dir) => cleanupWorkDir(dir)));
}

function describeFile(file) {
  return `${file.fileName || 'file'} (${formatBytes(file.fileSize || 0)})`;
}

// Положение водяного знака в сетке 3x3: первая буква - вертикаль (t/m/b), вторая - горизонталь (l/c/r).
const WATERMARK_POSITIONS = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];
const WATERMARK_MARGIN = 24;

/** Выражения x:y для фильтра overlay ffmpeg. Неизвестное значение - правый нижний угол (как было раньше). */
function overlayPosition(position) {
  const key = WATERMARK_POSITIONS.includes(position) ? position : 'br';
  const m = WATERMARK_MARGIN;
  const y = { t: `${m}`, m: '(H-h)/2', b: `H-h-${m}` }[key[0]];
  const x = { l: `${m}`, c: '(W-w)/2', r: `W-w-${m}` }[key[1]];
  return `${x}:${y}`;
}

module.exports = {
  WATERMARK_POSITIONS,
  overlayPosition,
  VIDEO_EXTENSIONS,
  AUDIO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  STICKER_EXTENSIONS,
  getExtension,
  isSupportedFile,
  formatSupportedFormats,
  buildBackKeyboard,
  buildResultKeyboard,
  safeOutputName,
  cleanupFiles,
  describeFile,
};
