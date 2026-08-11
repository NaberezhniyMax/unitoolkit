const { backOnly } = require('../../keyboards/navigationKeyboard');
const { escapeMarkdown } = require('../network/common/textSafety');
const { fetchJson, FunApiError } = require('./common/funApiClient');

const TOOL_NAME = 'uselessFact';
const TITLE = '🥱 *Useless Fact*';
const API_URL = 'https://uselessfacts.jsph.pl/api/v2/facts/random?language=en';

async function showFact(ctx) {
  await ctx.editMessageText(`${TITLE}\n\n⏳ Загружаю факт...`, { parse_mode: 'Markdown' });

  try {
    const data = await fetchJson(API_URL);
    const text = escapeMarkdown(data?.text) || 'Факт не найден.';
    await ctx.editMessageText(`${TITLE}\n\n💤 ${text}`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
  } catch (err) {
    const message = err instanceof FunApiError ? err.message : 'Не удалось получить факт. Возможно api сломался';
    await ctx.editMessageText(`${TITLE}\n(Пока только на английском)\n\n❌ ${message}`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
  }
}

function registerActions(bot) {
  bot.action('fun:tool:uselessFact', async (ctx) => {
    await ctx.answerCbQuery();
    await showFact(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions };
