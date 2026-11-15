const { backOnly } = require('../../keyboards/navigationKeyboard');
const { escapeMarkdown } = require('../network/common/textSafety');
const { fetchJson, FunApiError } = require('./common/funApiClient');
const { createView } = require('./common/messageView');
const { translate } = require('../../../utils/translator');

const TOOL_NAME = 'excuser';
const TITLE = '🙈 *Случайная отмазка*';
const API_URL = 'https://excuser-three.vercel.app/v1/excuse';

async function showExcuse(ctx, { viaCommand = false } = {}) {
  const view = createView(ctx, viaCommand);
  await view.show(`${TITLE}\n\n⏳ Придумываю отмазку...`, { parse_mode: 'Markdown' });

  try {
    const data = await fetchJson(API_URL);
    const entry = Array.isArray(data) ? data[0] : null;
    const original = String(entry?.excuse || '').trim();
    if (!original) throw new FunApiError('Отмазка не найдена.');

    const [excuse, category] = await Promise.all([
      translate(original),
      entry?.category ? translate(String(entry.category)) : Promise.resolve(null),
    ]);

    const categoryLine = category?.text ? `\n\n_Категория: ${escapeMarkdown(category.text)}_` : '';
    const note = excuse.translated ? '' : '\n\n_(не удалось перевести - показан оригинал)_';

    await view.show(`${TITLE}\n\n🗣 ${escapeMarkdown(excuse.text)}${categoryLine}${note}`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
  } catch (err) {
    const message = err instanceof FunApiError ? err.message : 'Не удалось получить отмазку.';
    await view.show(`${TITLE}\n\n❌ ${message}`, { parse_mode: 'Markdown', ...backOnly('fun:home') });
  }
}

function registerActions(bot) {
  bot.action('fun:tool:excuser', async (ctx) => {
    await ctx.answerCbQuery();
    await showExcuse(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, showExcuse };
