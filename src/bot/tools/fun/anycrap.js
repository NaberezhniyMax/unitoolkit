const { backOnly } = require('../../keyboards/navigationKeyboard');
const { escapeMarkdown } = require('../network/common/textSafety');
const { fetchJson, FunApiError } = require('./common/funApiClient');

const TOOL_NAME = 'anycrap';
const TITLE = '🗑 *Anycrap(Онли инглиш(..)*';
const API_URL = 'https://anycrap.shop/api/v1/products/random';

async function showProduct(ctx) {
  const apiKey = process.env.ANYCRAP_API_KEY;

  if (!apiKey) {
    await ctx.editMessageText(
      `${TITLE}\n\n⚠️ ANYCRAP_API_KEY не задан`,
      { parse_mode: 'Markdown', ...backOnly('fun:home') },
    );
    return;
  }

  await ctx.editMessageText(`${TITLE}\n\n⏳ Генерирую нейрослоп...`, { parse_mode: 'Markdown' });

  try {
    const data = await fetchJson(API_URL, { headers: { Authorization: `Bearer ${apiKey}` } });
    const product = Array.isArray(data?.data) ? data.data[0] : null;

    if (!product) throw new FunApiError('Товар не найден.');

    const categories = Array.isArray(product.categories) && product.categories.length
      ? `\n🏷 ${escapeMarkdown(product.categories.join(', '))}`
      : '';

    await ctx.editMessageText(
      `${TITLE}\n\n Какую только хрень не на нейрослопили,\n вот например: \n\n 📦 *${escapeMarkdown(product.name)}*\n${escapeMarkdown(product.description) || ''}${categories}`,
      { parse_mode: 'Markdown', ...backOnly('fun:home') },
    );
  } catch (err) {
    const message = err instanceof FunApiError ? err.message : 'Не удалось получить товар.';
    await ctx.editMessageText(`${TITLE}\n\n❌ ${message}`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
  }
}

function registerActions(bot) {
  bot.action('fun:tool:anycrap', async (ctx) => {
    await ctx.answerCbQuery();
    await showProduct(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions };
