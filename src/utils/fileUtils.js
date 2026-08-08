const fs = require('fs/promises');
const fsSync = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const MAX_FILE_SIZE_MB = 20; // ограничение Telegram Bot API на скачивание файлов ботом

/**
 * Создаёт уникальную временную рабочую директорию для одной операции.
 * @returns {Promise<string>} путь к папке
 */
async function createWorkDir() {
  const dir = path.join(os.tmpdir(), `toolkit-${crypto.randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

/**
 * Удаляет временную папку со всем содержимым. Ошибки очистки не должны ломать ответ пользователю.
 * @param {string} dir
 */
async function cleanupWorkDir(dir) {
  try {
    await fs.rm(dir, { recursive: true, force: true });
  } catch (err) {
    console.error('Не удалось очистить временную папку', dir, err);
  }
}

/**
 * Скачивает файл, отправленный пользователем в Telegram, во временную папку.
 * @param {import('telegraf').Context} ctx
 * @param {string} fileId
 * @param {string} destPath - куда сохранить файл локально
 */
async function downloadTelegramFile(ctx, fileId, destPath) {
  const link = await ctx.telegram.getFileLink(fileId);
  const response = await fetch(link.href ?? link);
  if (!response.ok) {
    throw new Error(`Не удалось скачать файл (HTTP ${response.status})`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  await fs.writeFile(destPath, buffer);
  return destPath;
}

/**
 * Проверяет, что размер файла не превышает лимит, доступный боту.
 * @param {number} sizeInBytes
 */
function isWithinSizeLimit(sizeInBytes) {
  return sizeInBytes <= MAX_FILE_SIZE_MB * 1024 * 1024;
}

/**
 * Человекочитаемый размер файла.
 * @param {number} bytes
 */
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} Б`;
  const units = ['КБ', 'МБ', 'ГБ'];
  let value = bytes;
  let unitIndex = -1;
  do {
    value /= 1024;
    unitIndex += 1;
  } while (value >= 1024 && unitIndex < units.length - 1);
  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

function fileExists(filePath) {
  return fsSync.existsSync(filePath);
}

module.exports = {
  MAX_FILE_SIZE_MB,
  createWorkDir,
  cleanupWorkDir,
  downloadTelegramFile,
  isWithinSizeLimit,
  formatBytes,
  fileExists,
};
