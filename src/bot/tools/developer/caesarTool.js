const { Markup } = require('telegraf');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const caesar = require('../../../utils/caesar');

const TOOL_NAME = 'caesarTool';
const TITLE = '🏛 *Шифр Цезаря*';
const MENU_BACK = 'dev:tool:caesar';
const QUICK_SHIFTS = [1, 2, 3, 5, 7, 10, 13];
const MAX_TEXT_LENGTH = 3000;
const BRUTE_SHOWN_LENGTH = 100;
const TELEGRAM_SAFE_LENGTH = 3800;

function sanitize(text) {
  return String(text).replace(/`/g, '´');
}

// ---------- форматирование (общее для меню и команд /caesar, /uncaesar) ----------

/** @returns {string[]} сообщения (обычно одно) */
function formatEncrypted(text, shift) {
  const result = caesar.encrypt(text, shift);
  return [`${TITLE}\n\n🔒 Зашифровано (сдвиг +${shift}):\n\`\`\`\n${sanitize(result)}\n\`\`\``];
}

function formatDecrypted(text, shift) {
  const result = caesar.decrypt(text, shift);
  return [`${TITLE}\n\n🔓 Расшифровано (сдвиг +${shift}):\n\`\`\`\n${sanitize(result)}\n\`\`\``];
}

function formatBruteForce(text) {
  const truncated = text.length > BRUTE_SHOWN_LENGTH;
  const source = truncated ? text.slice(0, BRUTE_SHOWN_LENGTH) : text;
  const lines = caesar.bruteForce(source).map(({ shift, text: variant }) => `+${shift}: ${sanitize(variant)}`);

  const note = truncated
    ? `\nПеребор по первым ${BRUTE_SHOWN_LENGTH} символам. Найдите подходящий сдвиг и расшифруйте весь текст: /uncaesar +сдвиг текст`
    : '\nНашли читаемый вариант? Полный текст: /uncaesar +сдвиг текст';

  // Делим на несколько сообщений, если не помещаемся в лимит Telegram.
  const chunks = [];
  let current = [];
  let length = 0;
  lines.forEach((line) => {
    if (length + line.length + 1 > TELEGRAM_SAFE_LENGTH && current.length) {
      chunks.push(current);
      current = [];
      length = 0;
    }
    current.push(line);
    length += line.length + 1;
  });
  if (current.length) chunks.push(current);

  return chunks.map((chunk, i) => {
    const header = i === 0 ? `${TITLE}\n\n🔎 Перебор сдвигов:` : `${TITLE}\n\n🔎 Продолжение:`;
    const footer = i === chunks.length - 1 ? note : '';
    return `${header}\n\`\`\`\n${chunk.join('\n')}\n\`\`\`${footer}`;
  });
}

// ---------- меню ----------

function modeMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔒 Зашифровать', 'caesar:mode:encrypt')],
    [Markup.button.callback('🔓 Расшифровать', 'caesar:mode:decrypt')],
    [Markup.button.callback('⬅ Назад', 'main:developer')],
  ]);
}

function shiftKeyboard(mode) {
  const quick = QUICK_SHIFTS.map((n) => Markup.button.callback(`+${n}`, `caesar:shift:${mode}:${n}`));
  const rows = [quick.slice(0, 4), quick.slice(4)];
  rows.push([Markup.button.callback('✏️ Свой сдвиг', `caesar:custom:${mode}`)]);
  if (mode === 'decrypt') rows.push([Markup.button.callback('🔎 Перебрать все сдвиги', 'caesar:brute')]);
  rows.push([Markup.button.callback('⬅ Назад', MENU_BACK)]);
  return Markup.inlineKeyboard(rows);
}

async function showModeMenu(ctx) {
  clearAwaitingInput(ctx);
  await ctx.editMessageText(
    `${TITLE}\n\nСдвигает буквы алфавита на N позиций. Поддерживаются латиница, русский и украинский.\n\n`
    + 'Команды: `/caesar +3 текст` и `/uncaesar +3 текст` (без +сдвига перебирает все варианты).\n\nВыберите операцию:',
    { parse_mode: 'Markdown', ...modeMenuKeyboard() },
  );
}

async function showShiftChoice(ctx, mode) {
  clearAwaitingInput(ctx);
  const verb = mode === 'encrypt' ? 'шифрования' : 'расшифровки';
  await ctx.editMessageText(`${TITLE}\n\nВыберите сдвиг для ${verb}:`, { parse_mode: 'Markdown', ...shiftKeyboard(mode) });
}

async function askForText(ctx, mode, shift) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitText', { mode, shift });
  const action = mode === 'encrypt' ? 'шифрования' : 'расшифровки';
  const shiftLabel = shift === null ? 'перебор всех сдвигов' : `сдвиг +${shift}`;
  await ctx.editMessageText(`${TITLE}\n\n✏️ Отправьте текст для ${action} (${shiftLabel}):`, {
    parse_mode: 'Markdown',
    ...backOnly(MENU_BACK),
  });
}

async function askForCustomShift(ctx, mode) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitShift', { mode });
  await ctx.editMessageText(`${TITLE}\n\n🔢 Отправьте сдвиг - целое число от 1 до 999:`, {
    parse_mode: 'Markdown',
    ...backOnly(MENU_BACK),
  });
}

async function replyAll(ctx, messages, extra) {
  for (let i = 0; i < messages.length; i += 1) {
    const isLast = i === messages.length - 1;
    // eslint-disable-next-line no-await-in-loop
    await ctx.reply(messages[i], { parse_mode: 'Markdown', ...(isLast ? extra : {}) });
  }
}

function registerActions(bot) {
  bot.action('dev:tool:caesar', async (ctx) => {
    await ctx.answerCbQuery();
    await showModeMenu(ctx);
  });

  bot.action(/^caesar:mode:(encrypt|decrypt)$/, async (ctx) => {
    await ctx.answerCbQuery();
    await showShiftChoice(ctx, ctx.match[1]);
  });

  bot.action(/^caesar:shift:(encrypt|decrypt):(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    await askForText(ctx, ctx.match[1], Number(ctx.match[2]));
  });

  bot.action(/^caesar:custom:(encrypt|decrypt)$/, async (ctx) => {
    await ctx.answerCbQuery();
    await askForCustomShift(ctx, ctx.match[1]);
  });

  bot.action('caesar:brute', async (ctx) => {
    await ctx.answerCbQuery();
    await askForText(ctx, 'decrypt', null);
  });
}

async function handleTextInput(ctx, text) {
  const { step, params } = ctx.session.awaitingInput;

  if (step === 'awaitShift') {
    const value = String(text).trim().replace(/^\+/, '');
    const shift = Number(value);
    if (!/^\d{1,3}$/.test(value) || !Number.isInteger(shift) || shift < 1) {
      // Ожидание сохраняется - можно сразу прислать правильное число.
      await ctx.reply(`${TITLE}\n\n⚠️ Нужно целое число от 1 до 999.`, { parse_mode: 'Markdown', ...backOnly(MENU_BACK) });
      return;
    }
    setAwaitingInput(ctx, TOOL_NAME, 'awaitText', { mode: params.mode, shift });
    await ctx.reply(`${TITLE}\n\n✏️ Сдвиг +${shift}. Теперь отправьте текст:`, { parse_mode: 'Markdown', ...backOnly(MENU_BACK) });
    return;
  }

  const value = String(text || '').slice(0, MAX_TEXT_LENGTH);
  clearAwaitingInput(ctx);

  let messages;
  if (params.mode === 'encrypt') messages = formatEncrypted(value, params.shift);
  else if (params.shift === null) messages = formatBruteForce(value);
  else messages = formatDecrypted(value, params.shift);

  await replyAll(ctx, messages, backOnly('main:developer'));
}

module.exports = {
  TOOL_NAME,
  registerActions,
  handleTextInput,
  formatEncrypted,
  formatDecrypted,
  formatBruteForce,
  MAX_TEXT_LENGTH,
};
