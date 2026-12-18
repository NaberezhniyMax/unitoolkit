const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { getDb } = require('../utils/db');
const { incrementOperations } = require('../utils/userStore');
const { getConfig } = require('./config');
const { signDownload } = require('./auth');
const { runTool } = require('./toolRunners');
const { tierOf } = require('../utils/premium');
const { storageMinutesFor } = require('../utils/limitsStore');

const ACTIVE = ['queued', 'processing'];
const MAX_TEXT = 4000;
const PREVIEW_EXT = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
  audio: ['mp3', 'ogg', 'oga', 'm4a', 'wav', 'opus', 'aac'],
  video: ['mp4', 'webm', 'mov'],
};

let botRef = null;
const queue = [];
let running = 0;
let cleanupTimer = null;

function setBot(bot) { botRef = bot; }
const now = () => Date.now();

function previewKind(name) {
  const ext = path.extname(name).slice(1).toLowerCase();
  return Object.keys(PREVIEW_EXT).find((kind) => PREVIEW_EXT[kind].includes(ext)) || null;
}

function parse(json, fallback) {
  try { return json ? JSON.parse(json) : fallback; } catch (err) { return fallback; }
}

/* ------------------------------------------------------------------ DB */

function createTask({ user, tool, uploads, params, text, url }) {
  const cfg = getConfig();
  const id = `t_${crypto.randomBytes(9).toString('base64url')}`;
  const workDir = path.join(cfg.tasksDir, id);
  const first = uploads[0];
  const fileName = first ? (first.name || first.chatFile?.name) : (text || url || 'Запрос').slice(0, 120);
  const fileSize = uploads.reduce((sum, u) => sum + (u.size || u.chatFile?.size || 0), 0);
  const ts = now();

  getDb().prepare(`INSERT INTO web_tasks
    (id, user_id, tool_id, tool_name, status, file_name, file_size, params, text_input, url_input, uploads, work_dir, created_at, updated_at, expires_at)
    VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, user.id, tool.id, tool.name, fileName, fileSize, JSON.stringify(params || {}), (text || '').slice(0, tool.maxText || MAX_TEXT), (url || '').slice(0, 2000),
      JSON.stringify(uploads), workDir, ts, ts, ts + storageMinutesFor(tierOf(user.id)) * 60 * 1000);
  return id;
}

function getTaskRow(id) {
  return getDb().prepare('SELECT * FROM web_tasks WHERE id = ?').get(String(id)) || null;
}

function listTaskRows(userId, limit = 50) {
  return getDb().prepare('SELECT * FROM web_tasks WHERE user_id = ? ORDER BY created_at DESC LIMIT ?').all(userId, limit);
}

function countActive(userId) {
  return getDb().prepare(`SELECT COUNT(*) AS n FROM web_tasks WHERE user_id = ? AND status IN ('queued','processing')`).get(userId).n;
}

function patchTask(id, patch) {
  const cols = [];
  const values = [];
  Object.entries(patch).forEach(([key, value]) => { cols.push(`${key} = ?`); values.push(value); });
  cols.push('updated_at = ?');
  values.push(now());
  getDb().prepare(`UPDATE web_tasks SET ${cols.join(', ')} WHERE id = ?`).run(...values, id);
}

/** Публичное представление задачи (без серверных путей, со ссылками на скачивание). */
function serialize(row) {
  const params = parse(row.params, {});
  // Пароль не возвращаем в клиент никогда.
  if ('password' in params) params.password = params.password ? '••••' : '';
  const result = parse(row.result, null);
  const expired = Boolean(row.files_deleted) || (row.expires_at && row.expires_at < now());
  const task = {
    id: row.id,
    toolId: row.tool_id,
    toolName: row.tool_name,
    status: row.status,
    fileName: row.file_name,
    fileSize: row.file_size,
    params,
    text: row.text_input || '',
    url: row.url_input || '',
    error: row.error || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
    expiresAt: row.expires_at,
    // Сколько осталось хранить результат, в мс на момент ответа: клиент считает остаток от времени получения (часы устройства не важны).
    expiresInMs: row.expires_at ? Math.max(0, row.expires_at - now()) : null,
    filesExpired: Boolean(result?.files?.length) && Boolean(expired),
    canRetry: ['error', 'cancelled'].includes(row.status) && !expired,
    result: null,
  };

  if (result) {
    const exp = row.expires_at;
    const link = (part, extra = '') => `/api/dl/${row.id}/${part}?e=${exp}&u=${row.user_id}&s=${signDownload(row.id, part, row.user_id, exp)}${extra}`;
    task.result = {
      files: (result.files || []).map((file, index) => ({
        name: file.name,
        size: file.size,
        synthetic: Boolean(file.synthetic),
        kind: previewKind(file.name),
        url: expired ? null : link(index),
        previewUrl: expired || !previewKind(file.name) ? null : link(index, '&inline=1'),
      })),
      zipUrl: !expired && (result.files || []).length > 1 ? link('all') : null,
      texts: result.texts || [],
    };
  }
  return task;
}

/* --------------------------------------------------------------- queue */

function enqueue(id) {
  queue.push(id);
  pump();
}

function pump() {
  const { concurrency } = getConfig();
  while (running < concurrency && queue.length) {
    const id = queue.shift();
    running += 1;
    process_(id).catch((err) => console.error('task error:', err)).finally(() => { running -= 1; pump(); });
  }
}

const TG_DOWNLOAD_TIMEOUT_MS = 60 * 1000;
const CHAT_FILE_HINT = 'Загрузите файл с устройства.';

/**
 * Скачивает файл, присланный боту в чат (кружок, фото, стикер...), по сохранённому file_id.
 * Ссылка запрашивается заново на каждую попытку. Причина отказа Telegram пишется в лог (без самой
 * ссылки: в ней токен бота) - раньше пользователь видел только голое "HTTP 403", а в логе не было ничего.
 */
async function downloadChatFile(upload, inDir) {
  if (!botRef) throw new Error('Бот недоступен для загрузки файла из чата.');
  const { fileId, name, size } = upload.chatFile;
  if (size && size > 20 * 1024 * 1024) throw new Error(`Файлы из чата больше 20 МБ скачать нельзя. ${CHAT_FILE_HINT}`);

  const ext = path.extname(String(name || '')).slice(1).toLowerCase() || '-';
  let failure = null;
  for (let attempt = 1; attempt <= 2 && !failure?.final; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const link = await botRef.telegram.getFileLink(fileId);
      // eslint-disable-next-line no-await-in-loop
      const response = await fetch(link.href ?? link, { signal: AbortSignal.timeout(TG_DOWNLOAD_TIMEOUT_MS) });
      if (response.ok) {
        // eslint-disable-next-line no-await-in-loop
        const buffer = Buffer.from(await response.arrayBuffer());
        const dest = path.join(inDir, `chat-${crypto.randomBytes(4).toString('hex')}-${path.basename(name).replace(/[^\p{L}\p{N}._ ()-]/gu, '_')}`);
        // eslint-disable-next-line no-await-in-loop
        await fs.writeFile(dest, buffer);
        return { path: dest, name, size: buffer.length };
      }
      // eslint-disable-next-line no-await-in-loop
      const body = (await response.text().catch(() => '')).slice(0, 200).replace(/\s+/g, ' ');
      failure = { status: response.status, detail: body, final: [400, 401, 403, 404].includes(response.status) && attempt > 1 };
    } catch (err) {
      // getFile: TelegramError с кодом ответа Bot API; иначе - сетевая ошибка или таймаут.
      const code = err?.response?.error_code || 0;
      failure = { status: code, detail: String(err?.response?.description || err?.message || err).slice(0, 200), final: false };
    }
  }

  console.error(`chat file download failed: status=${failure.status || 'network'} ext=${ext} detail=${failure.detail}`);
  if ([400, 401, 403, 404].includes(failure.status)) {
    throw new Error(`Telegram не отдал файл из чата (код ${failure.status}). ${CHAT_FILE_HINT}`);
  }
  throw new Error(`Не удалось скачать файл из чата${failure.status ? ` (код ${failure.status})` : ''}. ${CHAT_FILE_HINT}`);
}


/**
 * Пакетный режим: инструмент запускается по одному разу на каждый файл, результаты собираются вместе.
 * Ошибка отдельного файла не обрывает остальные - в итоге она попадает в текстовую заметку.
 * Ошибкой задача считается, только если не получилось ни одного файла.
 */
async function runBatch(job, uploads, outDir, isCancelled) {
  const files = [];
  const texts = [];
  const failed = [];
  const usedNames = new Set();

  for (let i = 0; i < uploads.length; i += 1) {
    if (isCancelled()) break;
    const upload = uploads[i];
    const subDir = path.join(outDir, `_b${i}`);
    // eslint-disable-next-line no-await-in-loop
    await fs.mkdir(subDir, { recursive: true });
    // eslint-disable-next-line no-await-in-loop
    const res = await runTool({ ...job, uploads: [upload], outDir: subDir });
    if (res.error) { failed.push(`${upload.name || i + 1}: ${res.error}`); continue; }

    for (const f of res.files) {
      // Одинаковые имена результатов (два файла с одним названием) не должны затирать друг друга.
      let name = f.name;
      if (usedNames.has(name.toLowerCase())) {
        const { name: base, ext } = path.parse(name);
        let n = 2;
        while (usedNames.has(`${base} (${n})${ext}`.toLowerCase())) n += 1;
        name = `${base} (${n})${ext}`;
      }
      usedNames.add(name.toLowerCase());
      files.push({ ...f, name });
    }
    res.texts.forEach((t) => texts.push(uploads.length > 1 ? { ...t, text: `${upload.name || `Файл ${i + 1}`}: ${t.text}` } : t));
  }

  if (!files.length && !texts.length) {
    return { files: [], texts: [], error: failed[0] ? `Не удалось обработать ни один файл. ${failed[0]}` : 'Инструмент не вернул результат.' };
  }
  if (failed.length) texts.push({ text: `Не обработано файлов: ${failed.length} из ${uploads.length}.\n${failed.slice(0, 5).join('\n')}`, plain: true });
  return { files, texts, error: null };
}

async function process_(id) {
  const row = getTaskRow(id);
  if (!row || row.status !== 'queued') return;
  patchTask(id, { status: 'processing' });

  const inDir = path.join(row.work_dir, 'in');
  const outDir = path.join(row.work_dir, 'out');
  await fs.mkdir(inDir, { recursive: true });
  await fs.mkdir(outDir, { recursive: true });

  const finish = (patch) => {
    // Пока задача выполнялась, её могли отменить - результат тогда не сохраняем.
    const current = getTaskRow(id);
    if (!current || current.status === 'cancelled') return false;
    // Срок хранения результата отсчитывается от ЗАВЕРШЕНИЯ, а не от создания: долгая задача не съедает своё время хранения.
    const finishedAt = now();
    patchTask(id, { ...patch, finished_at: finishedAt, expires_at: finishedAt + storageMinutesFor(tierOf(row.user_id)) * 60 * 1000 });
    return true;
  };

  try {
    const stored = parse(row.uploads, []);
    const uploads = [];
    for (const upload of stored) {
      // eslint-disable-next-line no-await-in-loop
      uploads.push(upload.chatFile ? await downloadChatFile(upload, inDir) : { ...upload, path: path.join(inDir, upload.stored) });
    }

    const params = parse(row.params, {});
    // Пароль нужен только на время обработки - сразу стираем его из базы.
    if (params.password) patchTask(id, { params: JSON.stringify({ ...params, password: '' }) });
    const job = { toolId: row.tool_id, user: { id: row.user_id }, params, text: row.text_input, url: row.url_input };
    // Одиночный инструмент (не склейка и не слоты) получил несколько файлов - обрабатываем каждый отдельно.
    const catalogTool = require('./catalog').loadCatalog().byId.get(row.tool_id);
    const batch = uploads.length > 1 && catalogTool && catalogTool.input === 'file' && !catalogTool.multi && !catalogTool.slots;
    const result = batch
      ? await runBatch(job, uploads, outDir, () => getTaskRow(id)?.status === 'cancelled')
      : await runTool({ ...job, uploads, outDir });

    if (result.error) {
      finish({ status: 'error', error: result.error.slice(0, 600) });
      return;
    }

    const saved = finish({
      status: 'completed',
      result: JSON.stringify({
        files: result.files.map((f) => ({ name: f.name, size: f.size, path: f.path, as: f.as || null })),
        texts: result.texts.map((t) => ({ text: String(t.text).slice(0, 8000), plain: Boolean(t.plain), markdown: !t.plain && t.parseMode === 'Markdown' })),
      }),
    });
    if (saved) {
      incrementOperations(row.user_id);
      await fs.rm(inDir, { recursive: true, force: true }); // вход больше не нужен
    }
  } catch (err) {
    console.error(`task ${id} failed:`, err);
    finish({ status: 'error', error: String(err.message || 'Ошибка обработки').slice(0, 600) });
  }
}

/**
 * Задача, результат которой делается сразу, без очереди (Фейк-чат): вызывающий рисует файлы в папку out.
 * Дальше это обычная задача: срок хранения, скачивание, отправка в чат, «Недавние задачи».
 * Если produce бросит ошибку - запись и папка удаляются, в списке задач ничего не остаётся.
 * @param {{ user: {id: number}, tool: {id: string, name: string}, title: string, produce: (outDir: string) => Promise<{ files: {name: string, path: string, size: number}[] }> }} opts
 */
async function createCompletedTask({ user, tool, title, produce }) {
  const id = createTask({ user, tool, uploads: [], params: {}, text: title, url: '' });
  const row = getTaskRow(id);
  const outDir = path.join(row.work_dir, 'out');
  try {
    await fs.mkdir(outDir, { recursive: true });
    const { files } = await produce(outDir);
    const finishedAt = now();
    patchTask(id, {
      status: 'completed',
      result: JSON.stringify({ files: files.map((f) => ({ name: f.name, size: f.size, path: f.path, as: null })), texts: [] }),
      finished_at: finishedAt,
      expires_at: finishedAt + storageMinutesFor(tierOf(user.id)) * 60 * 1000,
    });
    incrementOperations(user.id);
    return serialize(getTaskRow(id));
  } catch (err) {
    getDb().prepare('DELETE FROM web_tasks WHERE id = ?').run(id);
    await fs.rm(row.work_dir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

function cancelTask(id) {
  const row = getTaskRow(id);
  if (!row || !ACTIVE.includes(row.status)) return false;
  const index = queue.indexOf(id);
  if (index >= 0) queue.splice(index, 1);
  patchTask(id, { status: 'cancelled', finished_at: now() });
  return true;
}

/** Повтор: копирует сохранённые входные файлы в новую задачу. */
async function retryTask(oldRow, user) {
  const cfg = getConfig();
  if (oldRow.tool_id === 'pdfsec') return { error: 'Пароль не сохраняется. Запустите операцию заново и введите пароль.' };
  const inDir = path.join(oldRow.work_dir, 'in');
  const stored = parse(oldRow.uploads, []);
  const needsFiles = stored.some((u) => !u.chatFile);
  if (needsFiles) {
    try {
      await fs.access(inDir);
    } catch (err) {
      return { error: 'Исходные файлы уже удалены. Загрузите файл заново.' };
    }
  }
  const tool = { id: oldRow.tool_id, name: oldRow.tool_name };
  const newId = createTask({ user, tool, uploads: stored, params: parse(oldRow.params, {}), text: oldRow.text_input, url: oldRow.url_input });
  const newRow = getTaskRow(newId);
  if (needsFiles) {
    await fs.mkdir(path.join(newRow.work_dir, 'in'), { recursive: true });
    for (const upload of stored.filter((u) => !u.chatFile)) {
      // eslint-disable-next-line no-await-in-loop
      await fs.copyFile(path.join(inDir, upload.stored), path.join(newRow.work_dir, 'in', upload.stored));
    }
  }
  enqueue(newId);
  return { id: newId, expiresIn: storageMinutesFor(tierOf(user.id)) };
}

/* -------------------------------------------------------------- cleanup */

async function cleanupExpired() {
  const db = getDb();
  const rows = db.prepare('SELECT id, work_dir FROM web_tasks WHERE files_deleted = 0 AND expires_at < ? AND status NOT IN (\'queued\',\'processing\')').all(now());
  for (const row of rows) {
    // eslint-disable-next-line no-await-in-loop
    await fs.rm(row.work_dir, { recursive: true, force: true }).catch(() => {});
    db.prepare('UPDATE web_tasks SET files_deleted = 1 WHERE id = ?').run(row.id);
  }
  db.prepare('DELETE FROM web_tasks WHERE created_at < ?').run(now() - 7 * 24 * 60 * 60 * 1000);

  // Недозагруженные файлы (обрыв связи посреди загрузки) остаются во временной папке multer.
  const incoming = path.join(getConfig().tasksDir, '_incoming');
  for (const entry of await fs.readdir(incoming).catch(() => [])) {
    const full = path.join(incoming, entry);
    const stat = await fs.stat(full).catch(() => null);
    if (stat && now() - stat.mtimeMs > 60 * 60 * 1000) await fs.rm(full, { force: true }).catch(() => {});
  }
  db.prepare('DELETE FROM chat_files WHERE saved_at < ?').run(now() - 60 * 60 * 1000);
}

async function startTaskSystem(bot) {
  setBot(bot);
  const cfg = getConfig();
  await fs.mkdir(cfg.tasksDir, { recursive: true });

  // Задачи, прерванные перезапуском, нельзя продолжить - помечаем ошибкой.
  const interrupted = getDb().prepare(`UPDATE web_tasks SET status = 'error', error = ?, finished_at = ?, updated_at = ? WHERE status IN ('queued','processing')`)
    .run('Сервер перезапускался во время обработки. Повторите запуск.', now(), now()).changes;
  if (interrupted) console.warn(`⚠️ Mini App: прервано перезапуском задач: ${interrupted}`);

  // Осиротевшие папки (нет записи в базе) - удаляем.
  const known = new Set(getDb().prepare('SELECT id FROM web_tasks WHERE files_deleted = 0').all().map((r) => r.id));
  for (const entry of await fs.readdir(cfg.tasksDir).catch(() => [])) {
    if (entry !== '_incoming' && !known.has(entry)) await fs.rm(path.join(cfg.tasksDir, entry), { recursive: true, force: true }).catch(() => {});
  }

  await cleanupExpired();
  cleanupTimer = setInterval(() => cleanupExpired().catch((e) => console.error('cleanup error:', e)), 60 * 1000);
  cleanupTimer.unref();
}

function stopTaskSystem() {
  if (cleanupTimer) clearInterval(cleanupTimer);
}

// Как отправлять результат в чат: так же, как это делает сам бот (фото - фото, видео - видео и т.д.),
// а не вложением. Тип приходит от инструмента (поле as), для старых результатов - по расширению.
const PHOTO_EXT = new Set(['jpg', 'jpeg', 'png', 'webp']);
const VIDEO_EXT = new Set(['mp4', 'mov']);
const AUDIO_EXT = new Set(['mp3', 'm4a']);
const TG_PHOTO_LIMIT = 10 * 1024 * 1024;

function deliveryKind(file, asFile = false) {
  if (asFile) return 'document';
  const ext = path.extname(file.name || '').slice(1).toLowerCase();
  const as = file.as;
  if (as === 'photo' || (!as && PHOTO_EXT.has(ext))) return PHOTO_EXT.has(ext) && file.size <= TG_PHOTO_LIMIT ? 'photo' : 'document';
  if (as === 'sticker') return ext === 'webp' ? 'sticker' : 'document';
  if (as === 'animation' || (!as && ext === 'gif')) return ext === 'gif' || ext === 'mp4' ? 'animation' : 'document';
  if (as === 'video' || (!as && VIDEO_EXT.has(ext))) return VIDEO_EXT.has(ext) ? 'video' : 'document';
  if (as === 'videoNote') return ext === 'mp4' ? 'videoNote' : 'document';
  if (as === 'voice') return ['ogg', 'oga', 'opus'].includes(ext) ? 'voice' : 'document';
  if (as === 'audio' || (!as && AUDIO_EXT.has(ext))) return AUDIO_EXT.has(ext) ? 'audio' : 'document';
  return 'document';
}

const SEND_METHOD = { sticker: 'sendSticker', photo: 'sendPhoto', video: 'sendVideo', animation: 'sendAnimation', videoNote: 'sendVideoNote', voice: 'sendVoice', audio: 'sendAudio', document: 'sendDocument' };

const TG_BOT_UPLOAD_LIMIT = 50 * 1024 * 1024;

async function sendFileToChat(userId, file, asFile = false) {
  if (file.size > TG_BOT_UPLOAD_LIMIT) {
    const err = new Error('file too large for bot upload');
    err.expose = `Файл «${file.name}» больше 50 МБ - Telegram не даёт боту отправить такой файл в чат. Скачайте его кнопкой «Скачать».`;
    throw err;
  }
  const source = { source: file.path, filename: file.name };
  const kind = deliveryKind(file, asFile);
  if (kind !== 'document') {
    try {
      await botRef.telegram[SEND_METHOD[kind]](userId, source);
      return;
    } catch (err) {
      // Telegram может не принять фото (размеры, формат) - тогда отправляем файлом, а не теряем результат.
      console.warn(`send ${kind} failed, fallback to document:`, err.message);
    }
  }
  await botRef.telegram.sendDocument(userId, source);
}

/** Отправляет результаты задачи в чат с ботом. */
async function sendResultToChat(row, { asFile = false } = {}) {
  if (!botRef) throw new Error('Бот недоступен');
  const result = parse(row.result, null);
  if (!result) throw new Error('Нет результата');
  // «Синтетический» файл - текстовый результат, который сервер сам сложил в .txt, чтобы его можно было скачать файлом
  // («Случайный факт» и подобные). Отправляется либо он (asFile), либо сам текст - не оба сразу.
  const hasSynthetic = (result.files || []).some((f) => f.synthetic);
  for (const file of result.files || []) {
    if (file.synthetic && !asFile) continue;
    // eslint-disable-next-line no-await-in-loop
    await sendFileToChat(row.user_id, file, asFile);
  }
  if (hasSynthetic && asFile) return;
  for (const t of result.texts || []) {
    // eslint-disable-next-line no-await-in-loop
    await botRef.telegram.sendMessage(row.user_id, String(t.text).slice(0, 4000));
  }
}

module.exports = {
  ACTIVE, createCompletedTask, createTask, runBatch, getTaskRow, listTaskRows, countActive, patchTask, serialize, enqueue, cancelTask, retryTask,
  startTaskSystem, stopTaskSystem, sendResultToChat, cleanupExpired, previewKind, setBot, deliveryKind,
};
