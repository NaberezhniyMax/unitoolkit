const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'jsonFormatter';
const TITLE = '📄 *JSON Formatter*';
const MAX_OUTPUT_LENGTH = 3500;

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitJson', {});
  await ctx.editMessageText(`${TITLE}\n\nПриводит JSON к читаемому виду с отступами (2 пробела). Полезно для «минифицированного» JSON из логов или API-ответов.\n\n✏️ Отправьте JSON для форматирования:`, {
    parse_mode: 'Markdown',
    ...backOnly('main:developer'),
  });
}

async function showResult(ctx, rawJson) {
  let formatted;
  try {
    const parsed = JSON.parse(rawJson);
    formatted = JSON.stringify(parsed, null, 2);
  } catch (err) {
    clearAwaitingInput(ctx);
    await ctx.reply(`${TITLE}\n\n⚠️ Некорректный JSON: ${err.message}`, {
      parse_mode: 'Markdown',
      ...backOnly('main:developer'),
    });
    return;
  }

  clearAwaitingInput(ctx);
  const trimmed = formatted.length > MAX_OUTPUT_LENGTH
    ? `${formatted.slice(0, MAX_OUTPUT_LENGTH)}\n...(обрезано)`
    : formatted;

  await ctx.reply(`${TITLE}\n\n✅ Отформатированный JSON:\n\`\`\`json\n${trimmed}\n\`\`\``, {
    parse_mode: 'Markdown',
    ...backOnly('main:developer'),
  });
}

function registerActions(bot) {
  bot.action('dev:tool:jsonFormatter', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  await showResult(ctx, text);
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
