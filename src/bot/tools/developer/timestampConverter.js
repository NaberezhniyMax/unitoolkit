const { Markup } = require('telegraf');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'timestampConverter';
const TITLE = '🕒 *Timestamp Converter*';

function modeMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🕐 Текущее время', 'timestamp:mode:now')],
    [Markup.button.callback('Unix → Дата', 'timestamp:mode:toDate')],
    [Markup.button.callback('Дата → Unix', 'timestamp:mode:toUnix')],
    [Markup.button.callback('⬅ Назад', 'main:developer')],
  ]);
}

async function showModeMenu(ctx) {
  clearAwaitingInput(ctx);
  await ctx.editMessageText(`${TITLE}\n\nВыберите операцию:`, {
    parse_mode: 'Markdown',
    ...modeMenuKeyboard(),
  });
}

async function showNow(ctx) {
  const now = new Date();
  const unix = Math.floor(now.getTime() / 1000);
  await ctx.editMessageText(`${TITLE}\n\n✅ Текущее время:\n\`\`\`\nUnix: ${unix}\nISO: ${now.toISOString()}\n\`\`\``, {
    parse_mode: 'Markdown',
    ...backOnly('main:developer'),
  });
}

async function askForInput(ctx, mode) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitInput', { mode });
  const prompt = mode === 'toDate'
    ? '✏️ Отправьте Unix timestamp (в секундах):'
    : '✏️ Отправьте дату в формате: YYYY-MM-DD HH:mm:ss';
  await ctx.editMessageText(`${TITLE}\n\n${prompt}`, {
    parse_mode: 'Markdown',
    ...backOnly('dev:tool:timestamp'),
  });
}

function convertToDate(input) {
  const unix = Number(input.trim());
  if (Number.isNaN(unix)) throw new Error('invalid');
  const date = new Date(unix * 1000);
  if (Number.isNaN(date.getTime())) throw new Error('invalid');
  return date.toISOString();
}

function convertToUnix(input) {
  const normalized = input.trim().replace(' ', 'T');
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) throw new Error('invalid');
  return Math.floor(date.getTime() / 1000);
}

async function showResult(ctx, mode, input) {
  let value;
  try {
    value = mode === 'toDate' ? convertToDate(input) : convertToUnix(input);
  } catch (err) {
    clearAwaitingInput(ctx);
    await ctx.reply(`${TITLE}\n\n⚠️ Не удалось распознать значение. Проверьте формат и попробуйте снова.`, {
      parse_mode: 'Markdown',
      ...backOnly('main:developer'),
    });
    return;
  }
  clearAwaitingInput(ctx);
  await ctx.reply(`${TITLE}\n\n✅ Результат:\n\`\`\`\n${value}\n\`\`\``, {
    parse_mode: 'Markdown',
    ...backOnly('main:developer'),
  });
}

function registerActions(bot) {
  bot.action('dev:tool:timestamp', async (ctx) => {
    await ctx.answerCbQuery();
    await showModeMenu(ctx);
  });

  bot.action('timestamp:mode:now', async (ctx) => {
    await ctx.answerCbQuery();
    await showNow(ctx);
  });

  ['toDate', 'toUnix'].forEach((mode) => {
    bot.action(`timestamp:mode:${mode}`, async (ctx) => {
      await ctx.answerCbQuery();
      await askForInput(ctx, mode);
    });
  });
}

async function handleTextInput(ctx, text) {
  const { params } = ctx.session.awaitingInput;
  await showResult(ctx, params.mode, text);
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
