const { backOnly } = require('../../keyboards/navigationKeyboard');
const { escapeMarkdown } = require('../network/common/textSafety');
const { fetchJson, FunApiError } = require('./common/funApiClient');

const TOOL_NAME = 'excuser';
const TITLE = '🙈 *Excuser(онли инглиш(..)*';
const API_URL = 'https://excuser-three.vercel.app/v1/excuse';

async function showExcuse(ctx) {
  await ctx.editMessageText(`${TITLE}\n\n⏳ Придумываю отговорку...`, { parse_mode: 'Markdown' });

  try {
    const data = await fetchJson(API_URL);
    const entry = Array.isArray(data) ? data[0] : null;
    const excuse = escapeMarkdown(entry?.excuse) || 'Отговорка не найдена.';
    const category = entry?.category ? `\n\n_Категория: ${escapeMarkdown(entry.category)}_` : '';

    await ctx.editMessageText(`${TITLE}\n\n🗣 ${excuse}${category}`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
  } catch (err) {
    const message = err instanceof FunApiError ? err.message : 'Не удалось получить отговорку.';
    await ctx.editMessageText(`${TITLE}\n\n❌ ${message}`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
  }
}

function registerActions(bot) {
  bot.action('fun:tool:excuser', async (ctx) => {
    await ctx.answerCbQuery();
    await showExcuse(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions };
