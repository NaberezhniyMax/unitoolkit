const fs = require('fs/promises');
const path = require('path');
const sharp = require('sharp');
const { getDb } = require('../../utils/db');
const { normalizeModel, ValidationError } = require('./model');
const { renderChat, prepareAvatarImage } = require('./renderer');
const wallpapers = require('./wallpaperStore');

// Оркестрация рендера: проверка модели -> обои и аватар -> очередь (не больше N одновременно) -> PNG в папку задачи.
// Рендер занимает ~0.5 с и сотни МБ памяти на пике, поэтому одновременно рисуется не больше FAKECHAT_CONCURRENCY картинок,
// а лишние запросы ждут в очереди ограниченной длины; при переполнении пользователь получает «сервер занят».

const CONCURRENCY = Math.min(4, Math.max(1, Number.parseInt(process.env.FAKECHAT_CONCURRENCY, 10) || 2));
const QUEUE_LIMIT = 12;
const RENDER_TIMEOUT_MS = 15 * 1000;

class BusyError extends Error {}

let running = 0;
const waiting = [];

function acquire() {
  if (running < CONCURRENCY) { running += 1; return Promise.resolve(); }
  if (waiting.length >= QUEUE_LIMIT) return Promise.reject(new BusyError('busy'));
  return new Promise((resolve) => { waiting.push(resolve); });
}
function release() {
  const next = waiting.shift();
  if (next) next(); else running -= 1;
}

function countOutcome(outcome) {
  try {
    const day = new Date().toISOString().slice(0, 10);
    getDb().prepare('INSERT INTO fakechat_stats (day, outcome, n) VALUES (?, ?, 1) ON CONFLICT(day, outcome) DO UPDATE SET n = n + 1').run(day, outcome);
  } catch (err) { /* статистика не должна ломать рендер */ }
}

/** Аватар-фото: проверка по содержимому, квадрат 256x256, без метаданных. */
async function prepareAvatar(buffer, maxBytes) {
  if (!buffer || !buffer.length) return null;
  if (buffer.length > maxBytes) throw new ValidationError('Фото аватара слишком большое.');
  try {
    const meta = await sharp(buffer, { limitInputPixels: 25e6, failOn: 'error' }).metadata();
    if (!['jpeg', 'png', 'webp'].includes(meta.format)) throw new Error('format');
    return await sharp(buffer, { limitInputPixels: 25e6 }).rotate().resize(256, 256, { fit: 'cover' }).jpeg({ quality: 88 }).toBuffer();
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError('Не удалось прочитать фото аватара. Подойдут JPG, PNG и WebP.');
  }
}

/**
 * @param {{ userId: number, rawModel: object, avatar?: Buffer, limits: object, outDir: string }} job
 * @returns {Promise<{ files: { name: string, path: string, size: number }[] }>}
 */
async function renderToDir({ userId, rawModel, avatar, limits, outDir }) {
  const model = normalizeModel(rawModel, limits);

  // Обои: чужой или несуществующий идентификатор - отказ, а не молчаливая подмена.
  const wallpaper = await wallpapers.readFor(userId, model.wallpaper.id);
  if (!wallpaper) {
    const err = new ValidationError('Эти обои недоступны.');
    err.status = 403;
    throw err;
  }
  const avatarBuffer = model.contact.avatar.type === 'photo' ? await prepareAvatar(avatar, limits.maxImageMb * 1024 * 1024) : null;
  if (model.contact.avatar.type === 'photo' && !avatarBuffer) model.contact.avatar = { type: 'letter', letter: '', color: model.contact.avatar.color };

  await acquire();
  let timer;
  try {
    const avatarImage = avatarBuffer ? await prepareAvatarImage(avatarBuffer) : null;
    const result = await Promise.race([
      renderChat(model, { wallpaper, avatarImage }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Рендер занял слишком много времени.')), RENDER_TIMEOUT_MS); }),
    ]);
    const name = `fake-chat-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.png`;
    const file = path.join(outDir, name);
    await fs.writeFile(file, result.png);
    countOutcome('ok');
    return { files: [{ name, path: file, size: result.png.length }] };
  } catch (err) {
    countOutcome(err.code === 'too_tall' ? 'too_tall' : 'error');
    throw err;
  } finally {
    clearTimeout(timer);
    release();
  }
}

function stats(days = 7) {
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const rows = getDb().prepare('SELECT outcome, SUM(n) AS n FROM fakechat_stats WHERE day >= ? GROUP BY outcome').all(since);
  return Object.fromEntries(rows.map((r) => [r.outcome, r.n]));
}

module.exports = { renderToDir, BusyError, ValidationError, stats };
