const { clearAwaitingInput } = require('../../utils/session');
const { isAdminCtx } = require('../../utils/admins');
const { isSectionEnabled } = require('../../utils/toolAvailability');
const { loadCatalog, isToolEnabled } = require('../../web/catalog');
const { disabledMessage } = require('../../web/toolGate');
const { countOperation } = require('../../utils/operations');
const caesar = require('../../utils/caesar');
const { formatResult } = require('../tools/documents/textTools');
const caesarTool = require('../tools/developer/caesarTool');
const { showRandomCat } = require('../tools/fun/randomCat');
const { showFact } = require('../tools/fun/uselessFact');
const { showExcuse } = require('../tools/fun/excuser');

// Слэш-команды, которые работают с текстом или быстро запускают развлечения:
//   /toupper, /tolower, /howmanywords  - Документы → Работа с текстом
//   /caesar, /uncaesar                 - Разработчикам → Шифр Цезаря
//   /cat, /fact, /excuse               - Развлечения
// Файловые команды (/tomp3, /ocr ...) живут в mediaCommands.js.

const DEFAULT_CAESAR_SHIFT = 3;
const MAX_TEXT_LENGTH = 3000;

const SECTION_BY_COMMAND = {
  toupper: 'documents',
  tolower: 'documents',
  howmanywords: 'documents',
  caesar: 'developer',
  uncaesar: 'developer',
  cat: 'fun',
  fact: 'fun',
  excuse: 'fun',
};

/** Аргументы после команды: "/toupper@bot  привет" -> "привет". */
function getCommandArgs(ctx) {
  const raw = ctx.message?.text || '';
  const match = raw.match(/^\/[A-Za-z0-9_]+(?:@[A-Za-z0-9_]+)?[ \t\r\n]*([\s\S]*)$/);
  return match ? match[1].trim() : '';
}

/** Текст из аргументов команды либо из сообщения, на которое ответили командой (reply). */
function replyText(ctx) {
  const reply = ctx.message?.reply_to_message;
  return String(reply?.text || reply?.caption || '').trim();
}

// Команда -> id функции в каталоге (для отключения отдельной функции, а не всего раздела).
const TOOL_BY_COMMAND = {
  toupper: 'tupper', tolower: 'tlower', howmanywords: 'twc', caesar: 'caesar', uncaesar: 'caesar', cat: 'cat', fact: 'fact', excuse: 'excuse',
};

async function ensureAvailable(ctx, command) {
  if (isAdminCtx(ctx)) return true;
  if (!isSectionEnabled(SECTION_BY_COMMAND[command])) {
    await ctx.reply('🚫 Раздел временно отключён администратором');
    return false;
  }
  const tool = loadCatalog().byId.get(TOOL_BY_COMMAND[command]);
  if (tool && !isToolEnabled(tool)) {
    await ctx.reply(disabledMessage(tool));
    return false;
  }
  return true;
}

function command(bot, name, handler) {
  bot.command(name, async (ctx) => {
    clearAwaitingInput(ctx); // команда прерывает любой незавершённый ввод инструмента
    if (!(await ensureAvailable(ctx, name))) return;
    await handler(ctx);
  });
}

async function replyAll(ctx, messages) {
  for (const message of messages) {
    // eslint-disable-next-line no-await-in-loop
    await ctx.reply(message, { parse_mode: 'Markdown' });
  }
}

function registerTextCommands(bot) {
  // --- Работа с текстом ---
  const textCommand = (name, opKey, usage) => command(bot, name, async (ctx) => {
    const text = (getCommandArgs(ctx) || replyText(ctx)).slice(0, MAX_TEXT_LENGTH);
    if (!text) {
      await ctx.reply(`✏️ Напишите текст после команды: ${usage}\nИли ответьте этой командой на сообщение с текстом.`);
      return;
    }
    await ctx.reply(formatResult(opKey, text), { parse_mode: 'Markdown' });
    countOperation(ctx);
  });

  textCommand('toupper', 'upper', '/toupper ваш текст');
  textCommand('tolower', 'lower', '/tolower ваш текст');
  textCommand('howmanywords', 'wordsAndChars', '/howmanywords ваш текст');

  // --- Шифр Цезаря ---
  command(bot, 'caesar', async (ctx) => {
    const parsed = caesar.parseShiftArgs(getCommandArgs(ctx));
    const shift = parsed.shift ?? DEFAULT_CAESAR_SHIFT;
    const text = (parsed.text || replyText(ctx)).slice(0, MAX_TEXT_LENGTH);
    if (!text) {
      await ctx.reply(`✏️ Формат: /caesar +сдвиг текст, например /caesar +5 hello\nБез сдвига используется +${DEFAULT_CAESAR_SHIFT}.`);
      return;
    }
    await replyAll(ctx, caesarTool.formatEncrypted(text, shift));
    countOperation(ctx);
  });

  command(bot, 'uncaesar', async (ctx) => {
    const parsed = caesar.parseShiftArgs(getCommandArgs(ctx));
    const text = (parsed.text || replyText(ctx)).slice(0, MAX_TEXT_LENGTH);
    if (!text) {
      await ctx.reply('✏️ Формат: /uncaesar +сдвиг текст, например /uncaesar +5 mjqqt\nБез +сдвига бот переберёт все возможные сдвиги.');
      return;
    }
    const messages = parsed.shift === null
      ? caesarTool.formatBruteForce(text)
      : caesarTool.formatDecrypted(text, parsed.shift);
    await replyAll(ctx, messages);
    countOperation(ctx);
  });

  // --- Развлечения ---
  command(bot, 'cat', (ctx) => showRandomCat(ctx, { viaCommand: true }));
  command(bot, 'fact', (ctx) => showFact(ctx, { viaCommand: true }));
  command(bot, 'excuse', (ctx) => showExcuse(ctx, { viaCommand: true }));
}

module.exports = { registerTextCommands, getCommandArgs };
