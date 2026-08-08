const { Markup } = require('telegraf');
const { v4: uuidv4, v7: uuidv7 } = require('uuid');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'uuidGenerator';
const TITLE = '🆔 *UUID Generator*';

function versionMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('UUID v4', 'uuid:generate:v4')],
    [Markup.button.callback('UUID v7', 'uuid:generate:v7')],
    [Markup.button.callback('⬅ Назад', 'main:developer')],
  ]);
}

function generateUuid(version) {
  return version === 'v7' ? uuidv7() : uuidv4();
}

async function showVersionMenu(ctx) {
  clearAwaitingInput(ctx);
  await ctx.editMessageText(`${TITLE}\n\nГенерация уникальных идентификаторов.\nВыберите версию:`, {
    parse_mode: 'Markdown',
    ...versionMenuKeyboard(),
  });
}

async function showResult(ctx, version) {
  const value = generateUuid(version);
  await ctx.editMessageText(`${TITLE}\n\n✅ Результат (${version}):\n\`\`\`\n${value}\n\`\`\``, {
    parse_mode: 'Markdown',
    ...backOnly('main:developer'),
  });
}

function registerActions(bot) {
  bot.action('dev:tool:uuid', async (ctx) => {
    await ctx.answerCbQuery();
    await showVersionMenu(ctx);
  });

  bot.action('uuid:generate:v4', async (ctx) => {
    await ctx.answerCbQuery();
    await showResult(ctx, 'v4');
  });

  bot.action('uuid:generate:v7', async (ctx) => {
    await ctx.answerCbQuery();
    await showResult(ctx, 'v7');
  });
}

module.exports = { TOOL_NAME, registerActions };
