const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { getDb, DATA_DIR } = require('../../utils/db');

// Обои чата: 3 пресета из assets/wallpapers (общие) + свои обои пользователя.
// Свои - только владельцу: файл лежит в data/fakechat/<user_id>/, наружу отдаётся по подписанной ссылке (см. routes/fakechat.js).

const PRESET_DIR = path.join(__dirname, 'assets/wallpapers');
const USER_DIR = path.join(DATA_DIR, 'fakechat');
const PRESETS = ['preset-1', 'preset-2', 'preset-3'];
const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp']);
const MAX_PIXELS = 25e6; // защита от «картинок-бомб»: 25 мегапикселей на входе
const OUT_W = 1170;
const OUT_H = 2532;

class WallpaperError extends Error {}

const isPreset = (id) => PRESETS.includes(id);

function listForUser(userId) {
  return getDb().prepare('SELECT id, size, created_at FROM fakechat_wallpapers WHERE user_id = ? ORDER BY created_at DESC').all(Number(userId));
}

function countForUser(userId) {
  return getDb().prepare('SELECT COUNT(*) AS n FROM fakechat_wallpapers WHERE user_id = ?').get(Number(userId)).n;
}

function rowOwnedBy(id, userId) {
  return getDb().prepare('SELECT * FROM fakechat_wallpapers WHERE id = ? AND user_id = ?').get(String(id), Number(userId)) || null;
}

/**
 * Проверяет файл по содержимому (а не по расширению и MIME), убирает метаданные и приводит к 1170x2532 (cover по центру).
 * @returns {Promise<Buffer>} JPEG
 */
async function processImage(buffer, { maxBytes }) {
  if (!buffer || !buffer.length) throw new WallpaperError('Файл пустой.');
  if (buffer.length > maxBytes) throw new WallpaperError(`Файл больше ${Math.round(maxBytes / 1024 / 1024)} МБ.`);
  let meta;
  try {
    meta = await sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).metadata();
  } catch (err) {
    throw new WallpaperError('Не удалось прочитать изображение. Подойдут JPG, PNG и WebP.');
  }
  if (!ALLOWED_FORMATS.has(meta.format)) throw new WallpaperError('Подойдут только JPG, PNG и WebP.');
  if (!meta.width || !meta.height || meta.width < 200 || meta.height < 200) throw new WallpaperError('Картинка слишком маленькая (от 200 px).');
  try {
    return await sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
      .rotate() // учесть EXIF-ориентацию, после чего метаданные не сохраняются
      .resize(OUT_W, OUT_H, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 86 })
      .toBuffer();
  } catch (err) {
    throw new WallpaperError('Не удалось обработать изображение.');
  }
}

async function add(userId, buffer, { maxBytes, maxCount }) {
  if (countForUser(userId) >= maxCount) throw new WallpaperError(maxCount ? `Можно хранить не больше ${maxCount} своих обоев. Удалите ненужные.` : 'Свои обои недоступны.');
  const jpeg = await processImage(buffer, { maxBytes });
  const id = `wp_${crypto.randomBytes(9).toString('base64url')}`;
  const dir = path.join(USER_DIR, String(Number(userId)));
  await fs.mkdir(dir, { recursive: true });
  const file = `${id}.jpg`;
  await fs.writeFile(path.join(dir, file), jpeg);
  getDb().prepare('INSERT INTO fakechat_wallpapers (id, user_id, file, size, created_at) VALUES (?, ?, ?, ?, ?)').run(id, Number(userId), file, jpeg.length, Date.now());
  return { id, size: jpeg.length };
}

async function remove(userId, id) {
  const row = rowOwnedBy(id, userId);
  if (!row) return false;
  await fs.rm(path.join(USER_DIR, String(Number(userId)), row.file), { force: true }).catch(() => {});
  getDb().prepare('DELETE FROM fakechat_wallpapers WHERE id = ?').run(id);
  return true;
}

/** Путь к файлу обоев, если пользователь вправе его использовать (пресет или свои). Иначе null. */
function resolvePath(userId, id) {
  if (isPreset(id)) return path.join(PRESET_DIR, `${id}.jpg`);
  const row = rowOwnedBy(id, userId);
  return row ? path.join(USER_DIR, String(Number(userId)), row.file) : null;
}

async function readFor(userId, id) {
  const file = resolvePath(userId, id);
  if (!file) return null;
  try { return await fs.readFile(file); } catch (err) { return null; }
}

module.exports = { PRESETS, WallpaperError, isPreset, listForUser, countForUser, add, remove, resolvePath, readFor, processImage, rowOwnedBy };
