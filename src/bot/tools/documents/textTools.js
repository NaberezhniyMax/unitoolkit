const { Markup } = require('telegraf');
const figlet = require('figlet');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'textTools';
const TITLE = '📝 *Text Tools*';
const MAX_ASCII_ART_LENGTH = 15; // длинный текст даёт нечитаемо широкий ASCII-арт

function countWordsAndChars(t) {
  const words = t.trim().split(/\s+/).filter(Boolean).length;
  const chars = [...t].length;
  const charsNoSpaces = [...t.replace(/\s+/g, '')].length;
  return { words, chars, charsNoSpaces };
}

// plain: true - результат показывается обычным текстом (несколько строк), без code-блока.
const OPERATIONS = {
  upper: { label: 'ВЕРХНИЙ регистр', fn: (t) => t.toUpperCase() },
  lower: { label: 'нижний регистр', fn: (t) => t.toLowerCase() },
  wordsAndChars: {
    label: 'Кол-во слов и символов',
    plain: true,
    fn: (t) => {
      const { words, chars, charsNoSpaces } = countWordsAndChars(t);
      return `📖 Слов: *${words}*\n🔤 Символов: *${chars}*\n🔡 Без пробелов: *${charsNoSpaces}*`;
    },
  },
  asciiArt: {
    label: 'ASCII Art',
    fn: (t) => figlet.textSync(t.trim().slice(0, MAX_ASCII_ART_LENGTH) || ' ', { font: 'Standard' }),
  },
};

/**
 * Готовый текст ответа для операции. Общий для кнопок меню и слэш-команд
 * (/toupper, /tolower, /howmanywords), чтобы результат выглядел одинаково.
 */
function formatResult(opKey, text) {
  const op = OPERATIONS[opKey];
  const result = op.fn(text);
  const formatted = op.plain
    ? result
    : (result.includes('\n') ? `\`\`\`\n${result.replace(/`/g, '´')}\n\`\`\`` : `\`${result.replace(/`/g, '´')}\``);
  return `${TITLE}\n\n✅ Результат (${op.label}):\n${formatted}`;
}

function operationMenuKeyboard() {
  const rows = Object.entries(OPERATIONS).map(([key, op]) => [Markup.button.callback(op.label, `text:op:${key}`)]);
  rows.push([Markup.button.callback('⬅ Назад', 'documents:home')]);
  return Markup.inlineKeyboard(rows);
}

async function showOperationMenu(ctx) {
  clearAwaitingInput(ctx);
  await ctx.editMessageText(`${TITLE}\n\nВыберите операцию:`, {
    parse_mode: 'Markdown',
    ...operationMenuKeyboard(),
  });
}

async function askForText(ctx, opKey) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitText', { opKey });
  const hint = opKey === 'asciiArt'
    ? `\n\nЛучше всего работает с латиницей и цифрами, до ${MAX_ASCII_ART_LENGTH} символов.`
    : '';
  await ctx.editMessageText(`${TITLE}\n\nОперация: *${OPERATIONS[opKey].label}*${hint}\n\n✏️ Отправьте текст:`, {
    parse_mode: 'Markdown',
    ...backOnly('doc:tool:text'),
  });
}

async function showResult(ctx, opKey, text) {
  let reply;
  try {
    reply = formatResult(opKey, text);
  } catch (err) {
    clearAwaitingInput(ctx);
    await ctx.reply('⚠️ Не удалось обработать текст.', backOnly('documents:home'));
    return;
  }
  clearAwaitingInput(ctx);
  await ctx.reply(reply, { parse_mode: 'Markdown', ...backOnly('documents:home') });
}

function registerActions(bot) {
  bot.action('doc:tool:text', async (ctx) => {
    await ctx.answerCbQuery();
    await showOperationMenu(ctx);
  });

  Object.keys(OPERATIONS).forEach((opKey) => {
    bot.action(`text:op:${opKey}`, async (ctx) => {
      await ctx.answerCbQuery();
      await askForText(ctx, opKey);
    });
  });
}

async function handleTextInput(ctx, text) {
  const { params } = ctx.session.awaitingInput;
  await showResult(ctx, params.opKey, text);
}

module.exports = { TOOL_NAME, OPERATIONS, registerActions, handleTextInput, formatResult };
