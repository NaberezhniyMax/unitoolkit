const { Markup } = require('telegraf');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'base64Tool';
const TITLE = '🔐 *Text Crypto*';

function modeMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔒 Закодировать', 'base64:mode:encode')],
    [Markup.button.callback('🔓 Раскодировать', 'base64:mode:decode')],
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

async function askForText(ctx, mode) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitText', { mode });
  const label = mode === 'encode' ? 'кодирования' : 'декодирования';
  await ctx.editMessageText(`${TITLE}\n\n✏️ Отправьте текст для ${label}:`, {
    parse_mode: 'Markdown',
    ...backOnly('dev:tool:base64'),
  });
}

function process(mode, text) {
  if (mode === 'encode') {
    return Buffer.from(text, 'utf8').toString('base64');
  }
  return Buffer.from(text, 'base64').toString('utf8');
}

async function showResult(ctx, mode, text) {
  let result;
  try {
    result = process(mode, text);
    if (mode === 'decode' && result.length === 0) throw new Error('empty result');
  } catch (err) {
    clearAwaitingInput(ctx);
    await ctx.reply(`${TITLE}\n\n⚠️ Не удалось обработать текст. Проверьте корректность Base64.`, {
      parse_mode: 'Markdown',
      ...backOnly('main:developer'),
    });
    return;
  }
  clearAwaitingInput(ctx);
  await ctx.reply(`${TITLE}\n\n✅ Результат:\n\`\`\`\n${result}\n\`\`\``, {
    parse_mode: 'Markdown',
    ...backOnly('main:developer'),
  });
}

function registerActions(bot) {
  bot.action('dev:tool:base64', async (ctx) => {
    await ctx.answerCbQuery();
    await showModeMenu(ctx);
  });

  ['encode', 'decode'].forEach((mode) => {
    bot.action(`base64:mode:${mode}`, async (ctx) => {
      await ctx.answerCbQuery();
      await askForText(ctx, mode);
    });
  });
}

async function handleTextInput(ctx, text) {
  const { params } = ctx.session.awaitingInput;
  await showResult(ctx, params.mode, text);
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
