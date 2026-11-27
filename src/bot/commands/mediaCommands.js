const {
  ensureToolkitSession,
  getAwaitingInput,
  setAwaitingInput,
  clearAwaitingInput,
  setPendingAttachment,
} = require('../../utils/session');
const { isWithinSizeLimit } = require('../../utils/fileUtils');
const { FILE_TOO_LARGE_MESSAGE } = require('../../utils/messages');
const { getAcceptedSections } = require('../../utils/fileToolCompat');
const { isAdminCtx } = require('../../utils/admins');
const { disabledToolForKey, disabledMessage } = require('../../web/toolGate');
const { describeMessageFile } = require('../../utils/incomingFile');
const { MEDIA_TOOL_DEFINITIONS } = require('../tools/media/definitions');
const { isSupportedFile } = require('../tools/media/common/mediaUtils');
const mediaTools = require('../tools/media');
const { allFileTools } = require('../handlers/fileDelivery');
const { reuseAttachmentIfPossible } = require('../handlers/pendingInputHook');
const { backOnly } = require('../keyboards/navigationKeyboard');
const { COMMAND_TO_TOOL } = require('./commandToTool');

// Команда и файл, пересланные вместе, приходят двумя почти одновременными сообщениями.
// Пока идёт этот "запас", бот молчит и ждёт файл; не пришёл - показывает приглашение.
const FORWARD_GRACE_MS = 1500;
// Сколько команда ждёт файл после приглашения (для команд с несколькими инструментами).
const INTENT_TTL_MS = 2 * 60 * 1000;
// Файл, присланный ПЕРЕД командой (обратный порядок), подхватывается, только если он свежий.
const RECENT_PENDING_MS = 30 * 1000;

// Какой mediaType инструмента подходит для вида сообщения Telegram (по порядку предпочтения).
// Стикер сначала пробует инструменты для стикеров, потом для картинок.
const KIND_TO_MEDIA_TYPES = {
  sticker: ['sticker', 'image'],
  photo: ['image'],
  video: ['video'],
  video_note: ['video'],
  voice: ['audio'],
  audio: ['audio'],
};
// Для обычных документов вид неочевиден - ориентируемся на sectionKey из attachmentDetector.
const SECTION_TO_MEDIA_TYPES = { video: ['video'], audio: ['audio'], images: ['image'] };

const MEDIA_TYPE_LABELS = { video: 'видео', audio: 'аудио или голосовое', image: 'изображение', sticker: 'стикер' };
const SECTION_LABELS = {
  images: 'изображение',
  documentsPdf: 'PDF',
  documentsConvert: 'Word',
  documents: 'документ',
};

// Синонимы форматов для "/toformat <формат>".
const FORMAT_ALIASES = { jpeg: 'jpg', tif: 'tiff', docx: 'word', doc: 'word', ogg: 'voice', oga: 'voice' };

const timers = new Map(); // chatId -> таймер "запаса" на пересылку

// ---------- разрешение mapping -> реальные инструменты ----------

function toEntries(rawList, command) {
  return rawList
    .map(({ tool: key, preset, step, params, extensions, label }) => {
      const def = MEDIA_TOOL_DEFINITIONS[key] || null;
      const tool = def ? mediaTools[def.toolName] : allFileTools[key];
      if (!tool) {
        console.warn(`/${command}: инструмент "${key}" не найден - пропускаю`);
        return null;
      }
      if (preset !== undefined && !(def?.presets || []).some((item) => String(item.value) === String(preset))) {
        console.warn(`/${command}: у "${key}" нет пресета "${preset}" - пропускаю`);
        return null;
      }
      return { key, tool, def, preset, step: step || 'awaitFile', params: params || {}, extensions, label, sections: getAcceptedSections(tool) };
    })
    .filter(Boolean);
}

function presetValues(key) {
  return (MEDIA_TOOL_DEFINITIONS[key]?.presets || []).map((item) => String(item.value));
}

/** Форматы, которые понимает "/toformat <формат>": пресеты конвертации картинок и видео + команды /to<формат>. */
function supportedFormats() {
  const fromCommands = Object.keys(COMMAND_TO_TOOL)
    .filter((name) => name.startsWith('to') && name !== 'toformat')
    .map((name) => name.slice(2));
  return [...new Set([...presetValues('convertImage'), ...presetValues('convertVideo'), ...fromCommands])];
}

/** "/toformat bmp" -> инструменты, умеющие конвертировать в этот формат (по типу файла выберется нужный). */
function entriesForFormat(rawFormat) {
  let format = String(rawFormat || '').toLowerCase().replace(/^\./, '');
  format = FORMAT_ALIASES[format] || format;
  if (!format || format === 'format') return [];

  const raw = [...(COMMAND_TO_TOOL[`to${format}`] || [])];
  if (presetValues('convertImage').includes(format)) raw.push({ tool: 'convertImage', preset: format });
  if (presetValues('convertVideo').includes(format)) raw.push({ tool: 'convertVideo', preset: format });

  const seen = new Set();
  const unique = raw.filter((item) => {
    const id = `${item.tool}:${item.preset}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return toEntries(unique, 'toformat');
}

function resolveEntries(command, args) {
  if (command === 'toformat' && args) return entriesForFormat(args);
  return toEntries(COMMAND_TO_TOOL[command] || [], command);
}

function getExtension(fileName = '') {
  const parts = String(fileName).toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() : '';
}

function mediaTypesFor(file) {
  return KIND_TO_MEDIA_TYPES[file.kind] || SECTION_TO_MEDIA_TYPES[file.sectionKey] || [];
}

/** Выбирает инструмент по типу файла: mediaType из определения + проверка mime/расширения. */
function pickEntry(entries, file) {
  let best = null;
  for (const entry of entries) {
    let rank = 0;
    if (entry.extensions && !entry.extensions.includes(getExtension(file.fileName))) continue;
    if (entry.def) {
      rank = mediaTypesFor(file).indexOf(entry.def.mediaType);
      if (rank < 0 || !isSupportedFile(file, entry.def.mediaType)) continue;
    } else if (!entry.sections || !entry.sections.includes(file.sectionKey)) {
      continue;
    }
    if (!best || rank < best.rank) best = { entry, rank };
  }
  return best ? best.entry : null;
}

function needsPicker(entry) {
  return Boolean(entry.def?.presets) && entry.preset === undefined;
}

function describeNeeded(entries) {
  const labels = entries.flatMap((entry) => {
    if (entry.label) return [entry.label];
    if (entry.def) return [MEDIA_TYPE_LABELS[entry.def.mediaType]];
    return (entry.sections || []).map((section) => SECTION_LABELS[section]);
  });
  return [...new Set(labels.filter(Boolean))].join(' / ');
}

// ---------- намерение команды (одноразовое, с TTL) ----------

function setIntent(ctx, command, entries) {
  ensureToolkitSession(ctx);
  cancelTimer(ctx);
  ctx.session.commandIntent = { command, entries, savedAt: Date.now() };
  return ctx.session.commandIntent;
}

function peekIntent(ctx) {
  ensureToolkitSession(ctx);
  const intent = ctx.session.commandIntent || null;
  if (intent && Date.now() - intent.savedAt > INTENT_TTL_MS) {
    ctx.session.commandIntent = null;
    return null;
  }
  return intent;
}

/** Забирает намерение: оно срабатывает один раз, после этого обычное распознавание файлов снова работает. */
function takeIntent(ctx) {
  const intent = peekIntent(ctx);
  ctx.session.commandIntent = null;
  cancelTimer(ctx);
  return intent;
}

function timerKey(ctx) {
  return String(ctx.chat?.id ?? ctx.from?.id);
}

function cancelTimer(ctx) {
  const key = timerKey(ctx);
  if (timers.has(key)) {
    clearTimeout(timers.get(key));
    timers.delete(key);
  }
}

// ---------- запуск инструмента (без собственной логики обработки) ----------

// Ожидание файла для инструмента: шаг и параметры берутся из mapping (по умолчанию awaitFile),
// пресет - из команды (/topng = convertImage + 'png').
function awaitFileFor(ctx, entry) {
  const params = JSON.parse(JSON.stringify(entry.params)); // свежая копия: массивы вроде files не должны делиться между запусками
  if (entry.preset !== undefined) params.preset = entry.preset;
  setAwaitingInput(ctx, entry.def ? entry.def.toolName : entry.tool.TOOL_NAME, entry.step, params);
}

async function openTool(ctx, entry) {
  if (typeof entry.tool.startFlow === 'function') {
    await entry.tool.startFlow(ctx, entry.preset !== undefined ? { preset: entry.preset } : {});
    return;
  }
  awaitFileFor(ctx, entry);
  await ctx.reply(`📎 Пришлите файл (${describeNeeded([entry]) || 'файл'}).`, backOnly('main:home'));
}

async function promptAfterGrace(ctx, intent) {
  if (peekIntent(ctx) !== intent) return; // за это время файл пришёл или команду сменили

  if (intent.entries.length === 1) {
    // Один инструмент - дальше он сам ждёт файл (обычный режим), намерение больше не нужно.
    takeIntent(ctx);
    await openTool(ctx, intent.entries[0]);
    return;
  }
  // Несколько инструментов: тип файла узнаем, когда он придёт, - намерение остаётся до TTL.
  await ctx.reply(`📎 Пришлите файл (${describeNeeded(intent.entries)}) - выберу подходящий инструмент.`, backOnly('main:home'));
}

// ---------- обработка самой команды ----------

function parseCommand(text, botUsername) {
  const match = /^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?(?:\s+(\S+))?/i.exec(String(text || '').trim());
  if (!match) return null;
  if (match[2] && botUsername && match[2].toLowerCase() !== botUsername.toLowerCase()) return null;
  return { name: match[1].toLowerCase(), args: match[3] || '' };
}

function recentPendingFile(ctx) {
  const pending = ctx.session.pendingAttachment;
  if (!pending || Date.now() - pending.savedAt > RECENT_PENDING_MS) return null;
  return pending;
}

/** @returns {Promise<boolean>} false, если команду выполнить нечем (неизвестный формат и т.п.) */
async function handleCommand(ctx, { name: command, args }, withFile) {
  const resolved = resolveEntries(command, args);
  // Отключённые администратором функции (и функции отключённых разделов) недоступны и по слэш-команде.
  const entries = isAdminCtx(ctx) ? resolved : resolved.filter((entry) => !disabledToolForKey(entry.key));
  if (resolved.length > 0 && entries.length === 0) {
    await ctx.reply(disabledMessage(disabledToolForKey(resolved[0].key)));
    return false;
  }
  if (entries.length === 0) {
    if (command === 'toformat' && args) {
      await ctx.reply(`⚠️ Формат «${args}» не поддерживается. Доступно: ${supportedFormats().join(', ')}.`, backOnly('main:home'));
    }
    return false;
  }

  // Всё до первого await выполняется синхронно: файл, пришедший сразу следом, уже увидит намерение.
  clearAwaitingInput(ctx);
  const intent = setIntent(ctx, command, entries);
  if (withFile) return true; // файл уже есть (подпись/ответ на сообщение): сейчас он дойдёт до роутера файлов

  // Обратный порядок: файл прислали чуть раньше команды (сработало обычное распознавание).
  const pending = recentPendingFile(ctx);
  const entry = pending ? pickEntry(entries, pending) : null;
  if (entry) {
    takeIntent(ctx);
    if (needsPicker(entry)) {
      await openTool(ctx, entry); // выбор значения кнопками; файл подхватит pendingInputHook
    } else {
      awaitFileFor(ctx, entry);
      await reuseAttachmentIfPossible(ctx, null);
    }
    return true;
  }

  // Обычный порядок: даём файлу секунду-другую прийти следом, прежде чем просить его прислать.
  const timer = setTimeout(() => {
    timers.delete(timerKey(ctx));
    promptAfterGrace(ctx, intent).catch((err) => console.error(`/${command}: ошибка приглашения:`, err));
  }, FORWARD_GRACE_MS);
  timer.unref?.();
  timers.set(timerKey(ctx), timer);
  return true;
}

/**
 * Вызывается роутером файлов (documentInputRouter) для каждого входящего файла.
 *  - Нет активной команды: возвращает false, всё идёт как обычно (в том числе распознавание).
 *  - Подходящий инструмент найден: выставляет ему awaitFile и возвращает false - файл дальше
 *    обрабатывают существующие роутеры. Распознавание при этом не срабатывает, т.к. инструмент уже ждёт файл.
 *  - Нужен выбор значения кнопками: запоминает файл как pendingAttachment, открывает выбор, возвращает true.
 *  - Файл не подходит команде: отвечает пользователю и возвращает true (распознавание пропущено один раз).
 * Намерение одноразовое: следующий файл снова обрабатывается обычным образом.
 * @returns {Promise<boolean>} true - файл уже обработан здесь, роутеру делать нечего
 */
async function prepareCommandForFile(ctx, file) {
  const intent = takeIntent(ctx);
  if (!intent) return false;

  if (!isWithinSizeLimit(file.fileSize)) {
    await ctx.reply(FILE_TOO_LARGE_MESSAGE);
    return true;
  }

  const entry = pickEntry(intent.entries, file);
  if (!entry) {
    await ctx.reply(`⚠️ Для /${intent.command} нужен файл: ${describeNeeded(intent.entries)}. Пришлите подходящий.`, backOnly('main:home'));
    return true;
  }

  if (needsPicker(entry)) {
    setPendingAttachment(ctx, {
      fileId: file.fileId,
      fileName: file.fileName,
      mimeType: file.mimeType,
      fileSize: file.fileSize,
      sectionKey: file.sectionKey,
      kind: file.kind,
    });
    await openTool(ctx, entry);
    return true;
  }

  awaitFileFor(ctx, entry);
  return false;
}

// Точка вместо текста: "ответ точкой" на сообщение с файлом = "возьми вот этот файл".
function isDot(message) {
  return typeof message?.text === 'string' && message.text.trim() === '.';
}

// Точка принимается, только если бот действительно ждёт файл (инструмент ждёт файл или после команды
// осталось ожидание): иначе одинокая точка в ответ на файл - это просто текст.
function botWaitsForFile(ctx) {
  if (peekIntent(ctx)) return true;
  const awaiting = getAwaitingInput(ctx);
  const tool = awaiting ? allFileTools[awaiting.tool] : null;
  return Boolean(tool) && typeof tool.handleFileInput === 'function';
}

// Файл из сообщения, на которое ответили, обрабатывается ровно так же, как только что присланный.
// require внутри функции: documentInputRouter сам подключает этот модуль (иначе был бы цикл).
async function processRepliedFile(ctx, file) {
  const { handleIncomingFile } = require('../handlers/documentInputRouter');
  await handleIncomingFile(ctx, file);
}

function registerMediaCommands(bot) {
  bot.use(async (ctx, next) => {
    const message = ctx.message;
    const ownFile = describeMessageFile(message);
    // Ответ (reply) на сообщение с файлом - в том числе на файл, который прислал сам бот.
    const repliedFile = ownFile ? null : describeMessageFile(message?.reply_to_message);
    const parsed = parseCommand(message?.text ?? message?.caption, ctx.botInfo?.username);

    if (parsed && COMMAND_TO_TOOL[parsed.name]) {
      const started = await handleCommand(ctx, parsed, Boolean(ownFile || repliedFile));
      if (!started) return;
      if (ownFile) {
        await next(); // команда в подписи к файлу - дальше в роутер файлов
      } else if (repliedFile) {
        await processRepliedFile(ctx, repliedFile); // команда ответом на сообщение с файлом
      }
      return; // чистая команда: другим обработчикам текста её отдавать не нужно
    }

    if (repliedFile && isDot(message) && botWaitsForFile(ctx)) {
      await processRepliedFile(ctx, repliedFile);
      return;
    }

    // Любое другое действие (кнопка, обычный текст) отменяет ожидание файла после команды.
    if ((ctx.callbackQuery || message?.text) && ctx.session?.commandIntent) takeIntent(ctx);
    await next();
  });
}

module.exports = { registerMediaCommands, prepareCommandForFile, supportedFormats, COMMAND_TO_TOOL };
