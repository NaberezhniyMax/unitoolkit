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
  if (mediaType === 'sticker') return 'WEBP (статичный), WEBM (видео-стикер) — анимированные TGS не поддерживаются';
  return 'JPG, JPEG, PNG, WEBP';
}

function buildBackKeyboard(backCallback) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('⬅ Back', backCallback)],
  ]);
}

function buildResultKeyboard(backCallback) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('⬅ Back', backCallback)],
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

module.exports = {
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
