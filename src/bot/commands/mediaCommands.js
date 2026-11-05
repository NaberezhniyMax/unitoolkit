const {
  ensureToolkitSession,
  setAwaitingInput,
  clearAwaitingInput,
  setPendingAttachment,
} = require('../../utils/session');
const { isWithinSizeLimit } = require('../../utils/fileUtils');
const { FILE_TOO_LARGE_MESSAGE } = require('../../utils/messages');
const { getAcceptedSections } = require('../../utils/fileToolCompat');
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

const FILE_MESSAGE_KEYS = ['document', 'video', 'video_note', 'audio', 'voice', 'photo', 'sticker'];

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
const SECTION_LABELS = { documentsPdf: 'PDF', documentsConvert: 'документ Word', documentsExcel: 'таблица', documents: 'документ' };

const timers = new Map(); // chatId -> таймер "запаса" на пересылку

// ---------- разрешение mapping -> реальные инструменты ----------

function resolveEntries(command) {
  return (COMMAND_TO_TOOL[command] || [])
    .map(({ tool: key, preset }) => {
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
      return { key, tool, def, preset, sections: getAcceptedSections(tool) };
    })
    .filter(Boolean);
}

function mediaTypesFor(file) {
  return KIND_TO_MEDIA_TYPES[file.kind] || SECTION_TO_MEDIA_TYPES[file.sectionKey] || [];
}

/** Выбирает инструмент по типу файла: mediaType из определения + проверка mime/расширения. */
function pickEntry(entries, file) {
  let best = null;
  for (const entry of entries) {
    let rank = 0;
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
  const labels = entries.flatMap((entry) => (entry.def
    ? [MEDIA_TYPE_LABELS[entry.def.mediaType]]
    : (entry.sections || []).map((section) => SECTION_LABELS[section])));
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

async function openTool(ctx, entry) {
  if (typeof entry.tool.startFlow === 'function') {
    await entry.tool.startFlow(ctx, entry.preset !== undefined ? { preset: entry.preset } : {});
    return;
  }
  setAwaitingInput(ctx, entry.tool.TOOL_NAME, 'awaitFile', {});
  await ctx.reply(`📎 Пришлите файл (${describeNeeded([entry]) || 'файл'}).`, backOnly('main:home'));
}

function awaitFileFor(ctx, entry) {
  const params = entry.preset !== undefined ? { preset: entry.preset } : {};
  setAwaitingInput(ctx, entry.def ? entry.def.toolName : entry.tool.TOOL_NAME, 'awaitFile', params);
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
  const match = /^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?(?=\s|$)/i.exec(String(text || '').trim());
  if (!match) return null;
  if (match[2] && botUsername && match[2].toLowerCase() !== botUsername.toLowerCase()) return null;
  return match[1].toLowerCase();
}

function recentPendingFile(ctx) {
  const pending = ctx.session.pendingAttachment;
  if (!pending || Date.now() - pending.savedAt > RECENT_PENDING_MS) return null;
  return pending;
}

async function handleCommand(ctx, command, withFile) {
  const entries = resolveEntries(command);
  if (entries.length === 0) return;

  // Всё до первого await выполняется синхронно: файл, пришедший сразу следом, уже увидит намерение.
  clearAwaitingInput(ctx);
  const intent = setIntent(ctx, command, entries);
  if (withFile) return; // команда в подписи к файлу: этот же апдейт сейчас дойдёт до роутера файлов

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
    return;
  }

  // Обычный порядок: даём файлу секунду-другую прийти следом, прежде чем просить его прислать.
  const timer = setTimeout(() => {
    timers.delete(timerKey(ctx));
    promptAfterGrace(ctx, intent).catch((err) => console.error(`/${command}: ошибка приглашения:`, err));
  }, FORWARD_GRACE_MS);
  timer.unref?.();
  timers.set(timerKey(ctx), timer);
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

function isFileMessage(message) {
  return FILE_MESSAGE_KEYS.some((key) => message && message[key]);
}

function registerMediaCommands(bot) {
  bot.use(async (ctx, next) => {
    const message = ctx.message;
    const withFile = isFileMessage(message);
    const command = parseCommand(message?.text ?? message?.caption, ctx.botInfo?.username);

    if (command && COMMAND_TO_TOOL[command]) {
      await handleCommand(ctx, command, withFile);
      if (withFile) await next(); // файл с командой в подписи - дальше в роутер файлов
      return; // чистая команда: другим обработчикам текста её отдавать не нужно
    }

    // Любое другое действие (кнопка, обычный текст) отменяет ожидание файла после команды.
    if ((ctx.callbackQuery || message?.text) && ctx.session?.commandIntent) takeIntent(ctx);
    await next();
  });
}

module.exports = { registerMediaCommands, prepareCommandForFile, COMMAND_TO_TOOL };
