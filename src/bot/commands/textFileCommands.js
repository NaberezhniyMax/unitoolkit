const fs = require('fs/promises');
const path = require('path');
const { ensureToolkitSession, clearAwaitingInput } = require('../../utils/session');
const { createWorkDir, cleanupWorkDir, downloadTelegramFile, isWithinSizeLimit } = require('../../utils/fileUtils');
const { describeMessageFile } = require('../../utils/incomingFile');
const { countOperation } = require('../../utils/operations');
const { isAdminCtx } = require('../../utils/admins');
const { isSectionEnabled } = require('../../utils/toolAvailability');
const { stripConverterHeader } = require('../../services/convert/markdown');

// /txt и /tomd с текстом:
//   /txt <текст>, /tomd <текст>       - файл .txt / .md из текста (аргумент или ответ на текстовое сообщение);
//   /txt join <текст>, /tomd join ... - дописать текст в конец .txt/.md файла: файл прикреплён к команде
//                                       или команда отправлена ответом на файл; без текста бот ждёт его следующим сообщением.
// /tomd с документом (pdf, docx...) без join - это прежняя конвертация, её обрабатывает mediaCommands.js.

const MAX_TEXT = 100000;
const MAX_JOIN_FILE = 2 * 1024 * 1024;
const JOIN_WAIT_MS = 3 * 60 * 1000;
const TEXT_EXT = new Set(['txt', 'md', 'markdown']);
const EXT_BY_COMMAND = { txt: 'txt', tomd: 'md' };

function parseTextFileCommand(message, botUsername) {
  const raw = String(message?.text ?? message?.caption ?? '');
  const match = /^\/(txt|tomd)(?:@([a-z0-9_]+))?(?=\s|$)([\s\S]*)$/i.exec(raw.trim());
  if (!match) return null;
  if (match[2] && botUsername && match[2].toLowerCase() !== botUsername.toLowerCase()) return null;
  const rest = match[3].trim();
  const join = /^join(?=\s|$)([\s\S]*)$/i.exec(rest);
  return { name: match[1].toLowerCase(), join: Boolean(join), args: join ? join[1].trim() : rest };
}

const repliedText = (message) => String(message?.reply_to_message?.text || message?.reply_to_message?.caption || '').trim();

/** "Первая строка текста" -> безопасное имя файла. */
function fileBaseName(text) {
  const first = String(text).split('\n').find((line) => line.trim()) || '';
  const cleaned = first.replace(/^[#>*\-\s]+/, '').replace(/[\\/:*?"<>|\u0000-\u001F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim();
  return cleaned || `text-${new Date().toISOString().slice(0, 10)}`;
}

const normalizeText = (text) => String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

/** Склейка: к исходному тексту добавляется новый. Markdown - через пустую строку (новый абзац), txt - с новой строки. */
function joinTexts(original, addition, ext) {
  const base = normalizeText(original).replace(/\s+$/, '');
  const add = normalizeText(addition).replace(/^\n+/, '').replace(/\s+$/, '');
  if (!base) return `${add}\n`;
  return `${base}${ext === 'md' ? '\n\n' : '\n'}${add}\n`;
}

async function sendTextFile(ctx, text, baseName, ext, caption) {
  await ctx.replyWithDocument({ source: Buffer.from(text, 'utf8'), filename: `${baseName}.${ext}` }, { caption });
}

async function ensureAllowed(ctx) {
  if (isAdminCtx(ctx) || isSectionEnabled('documents')) return true;
  await ctx.reply('🚫 Раздел временно отключён администратором');
  return false;
}

/** Скачивает текстовый файл и дописывает в него текст. */
async function joinIntoFile(ctx, file, addition, command) {
  const ext = EXT_BY_COMMAND[command];
  const srcExt = path.extname(file.fileName || '').slice(1).toLowerCase();
  if (file.kind !== 'document' || !TEXT_EXT.has(srcExt)) {
    await ctx.reply('⚠️ Для join нужен файл .txt или .md. Прикрепите его к команде или ответьте командой на такой файл.');
    return false;
  }
  if (!isWithinSizeLimit(file.fileSize) || file.fileSize > MAX_JOIN_FILE) {
    await ctx.reply('⚠️ Файл слишком большой для join (до 2 МБ).');
    return false;
  }

  const workDir = await createWorkDir();
  try {
    const local = path.join(workDir, 'source');
    await downloadTelegramFile(ctx, file.fileId, local);
    const original = stripConverterHeader(await fs.readFile(local, 'utf8')); // водяной знак конвертера в начале не переносим
    const result = joinTexts(original, addition, ext);
    const base = path.basename(file.fileName, path.extname(file.fileName)) || 'file';
    await sendTextFile(ctx, result, base, ext, `✅ Текст добавлен в конец файла (${result.length.toLocaleString('ru-RU')} символов).`);
    countOperation(ctx);
    return true;
  } catch (err) {
    console.error('text file join error:', err);
    await ctx.reply('⚠️ Не удалось обработать файл. Проверьте, что это текстовый файл в кодировке UTF-8.');
    return false;
  } finally {
    await cleanupWorkDir(workDir);
  }
}

async function handleJoin(ctx, parsed) {
  const message = ctx.message;
  const file = describeMessageFile(message) || describeMessageFile(message.reply_to_message);
  const usage = `✏️ Как дописать текст в файл:\n• прикрепите .txt или .md и в подписи напишите /${parsed.name} join ваш текст;\n• или ответьте на файл: /${parsed.name} join ваш текст.\nЕсли текст не указан, бот попросит прислать его отдельным сообщением.`;
  if (!file) { await ctx.reply(usage); return; }

  const srcExt = path.extname(file.fileName || '').slice(1).toLowerCase();
  if (file.kind !== 'document' || !TEXT_EXT.has(srcExt)) {
    await ctx.reply('⚠️ Для join нужен файл .txt или .md.');
    return;
  }
  if (parsed.args) { await joinIntoFile(ctx, file, parsed.args.slice(0, MAX_TEXT), parsed.name); return; }

  // Текста нет - ждём следующее сообщение пользователя.
  ensureToolkitSession(ctx);
  ctx.session.textJoin = { command: parsed.name, file, savedAt: Date.now() };
  await ctx.reply('✏️ Пришлите текст, который нужно добавить в конец файла. Отмена - /start.');
}

async function handleCreate(ctx, parsed) {
  const text = normalizeText(parsed.args || repliedText(ctx.message)).slice(0, MAX_TEXT);
  if (!text.trim()) {
    await ctx.reply(`✏️ Напишите текст после команды: /${parsed.name} ваш текст\nИли ответьте командой на сообщение с текстом.\nДописать текст в существующий файл: /${parsed.name} join ваш текст (ответом на файл или с прикреплённым файлом).`);
    return;
  }
  const ext = EXT_BY_COMMAND[parsed.name];
  await sendTextFile(ctx, `${text.replace(/\s+$/, '')}\n`, fileBaseName(text), ext, `✅ Файл .${ext}: ${text.length.toLocaleString('ru-RU')} символов.`);
  countOperation(ctx);
}

function registerTextFileCommands(bot) {
  bot.use(async (ctx, next) => {
    const message = ctx.message;
    if (!message) return next();

    // Ждём текст для join: любое следующее обычное сообщение (не команда).
    const pending = ctx.session?.textJoin;
    if (pending) {
      const fresh = Date.now() - pending.savedAt < JOIN_WAIT_MS;
      const isPlainText = typeof message.text === 'string' && !message.text.startsWith('/');
      if (!fresh || ctx.callbackQuery || message.text?.startsWith('/')) ctx.session.textJoin = null;
      else if (isPlainText) {
        ctx.session.textJoin = null;
        await joinIntoFile(ctx, pending.file, message.text.slice(0, MAX_TEXT), pending.command);
        return undefined;
      }
    }

    const parsed = parseTextFileCommand(message, ctx.botInfo?.username);
    if (!parsed) return next();

    const ownFile = describeMessageFile(message);
    const repliedFile = ownFile ? null : describeMessageFile(message.reply_to_message);
    const hasFile = Boolean(ownFile || repliedFile);

    // /tomd с файлом без join - прежняя конвертация документа; /tomd без файла и без текста - тоже (бот ждёт файл).
    if (parsed.name === 'tomd' && !parsed.join) {
      const hasText = Boolean(parsed.args || repliedText(message));
      if (hasFile || !hasText) return next();
    }

    clearAwaitingInput(ctx);
    if (!(await ensureAllowed(ctx))) return undefined;
    if (parsed.join) await handleJoin(ctx, parsed);
    else if (hasFile) await ctx.reply(`ℹ️ /txt создаёт файл из текста. Чтобы дописать текст в файл, используйте /${parsed.name} join ваш текст.`);
    else await handleCreate(ctx, parsed);
    return undefined;
  });
}

module.exports = { registerTextFileCommands, parseTextFileCommand, joinTexts, fileBaseName };
