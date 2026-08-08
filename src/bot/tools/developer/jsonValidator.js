const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'jsonValidator';
const TITLE = '🧪 *JSON Validator*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitJson', {});
  await ctx.editMessageText(`${TITLE}\n\nПроверяет, является ли присланный текст синтаксически корректным JSON. Если нет — покажет точную причину и место ошибки (без изменения самого текста).\n\n✏️ Отправьте JSON для проверки:`, {
    parse_mode: 'Markdown',
    ...backOnly('main:developer'),
  });
}

async function showResult(ctx, rawJson) {
  clearAwaitingInput(ctx);
  try {
    JSON.parse(rawJson);
    await ctx.reply(`${TITLE}\n\n✅ JSON корректен.`, {
      parse_mode: 'Markdown',
      ...backOnly('main:developer'),
    });
  } catch (err) {
    await ctx.reply(`${TITLE}\n\n❌ JSON некорректен:\n${err.message}`, {
      parse_mode: 'Markdown',
      ...backOnly('main:developer'),
    });
  }
}

function registerActions(bot) {
  bot.action('dev:tool:jsonValidator', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  await showResult(ctx, text);
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
