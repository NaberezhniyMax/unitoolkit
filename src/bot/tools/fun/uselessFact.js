const { backOnly } = require('../../keyboards/navigationKeyboard');
const { escapeMarkdown } = require('../network/common/textSafety');
const { fetchJson, FunApiError } = require('./common/funApiClient');
const { createView } = require('./common/messageView');
const { translate } = require('../../../utils/translator');

const TOOL_NAME = 'uselessFact';
const TITLE = '🥱 *Бесполезный факт*';
const API_URL = 'https://uselessfacts.jsph.pl/api/v2/facts/random?language=en';

async function showFact(ctx, { viaCommand = false } = {}) {
  const view = createView(ctx, viaCommand);
  await view.show(`${TITLE}\n\n⏳ Загружаю факт...`, { parse_mode: 'Markdown' });

  try {
    const data = await fetchJson(API_URL);
    const original = String(data?.text || '').trim();
    if (!original) throw new FunApiError('Факт не найден.');

    const { text: translated, translated: ok } = await translate(original);
    const body = ok
      ? `💤 ${escapeMarkdown(translated)}\n\n_Оригинал: ${escapeMarkdown(original)}_`
      : `💤 ${escapeMarkdown(original)}\n\n_(не удалось перевести - показан оригинал)_`;

    await view.show(`${TITLE}\n\n${body}`, { parse_mode: 'Markdown', ...backOnly('fun:home') });
  } catch (err) {
    const message = err instanceof FunApiError ? err.message : 'Не удалось получить факт. Возможно api сломался';
    await view.show(`${TITLE}\n\n❌ ${message}`, { parse_mode: 'Markdown', ...backOnly('fun:home') });
  }
}

function registerActions(bot) {
  bot.action('fun:tool:uselessFact', async (ctx) => {
    await ctx.answerCbQuery();
    await showFact(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, showFact };
