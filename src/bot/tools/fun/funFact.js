const { backOnly } = require('../../keyboards/navigationKeyboard');
const { escapeMarkdown } = require('../network/common/textSafety');
const { fetchJson, FunApiError } = require('./common/funApiClient');

const TOOL_NAME = 'funFact';
const TITLE = '🎲 *Fun Fact*';
// numbersapi.com официально отдаёт ответы только по обычному HTTP (сертификат для HTTPS
// не поддерживается надёжно) — запрос по https:// обрывался на этапе TLS без внятной
// ошибки, из-за чего инструмент выглядел как "не отвечает". http:// работает стабильно.
const API_URL = 'http://numbersapi.com/random/trivia?json';

async function showFact(ctx) {
  await ctx.editMessageText(`${TITLE}\n\n⏳ Загружаю факт...`, { parse_mode: 'Markdown' });

  try {
    const data = await fetchJson(API_URL);
    const text = escapeMarkdown(data?.text) || 'Факт не найден.';
    await ctx.editMessageText(`${TITLE}\n\n💡 ${text}`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
  } catch (err) {
    const message = err instanceof FunApiError ? err.message : 'Не удалось получить факт. Возможно api сломался';
    await ctx.editMessageText(`${TITLE}\n\n❌ ${message}`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
  }
}

function registerActions(bot) {
  bot.action('fun:tool:funFact', async (ctx) => {
    await ctx.answerCbQuery();
    await showFact(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions };
