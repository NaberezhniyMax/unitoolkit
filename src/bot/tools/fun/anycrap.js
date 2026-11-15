const { backOnly } = require('../../keyboards/navigationKeyboard');
const { escapeMarkdown } = require('../network/common/textSafety');
const { fetchJson, FunApiError } = require('./common/funApiClient');
const { translate } = require('../../../utils/translator');

const TOOL_NAME = 'anycrap';
const TITLE = '🗑 *Anycrap*';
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

    // Название, описание и категории приходят на английском - переводим параллельно.
    const [name, description, categoriesTr] = await Promise.all([
      translate(product.name),
      product.description ? translate(product.description) : Promise.resolve({ text: '' }),
      Array.isArray(product.categories) && product.categories.length
        ? translate(product.categories.join(', '))
        : Promise.resolve({ text: '' }),
    ]);
    const categories = categoriesTr.text ? `\n🏷 ${escapeMarkdown(categoriesTr.text)}` : '';

    await ctx.editMessageText(
      `${TITLE}\n\n Какую только хрень не на нейрослопили,\n вот например: \n\n 📦 *${escapeMarkdown(name.text)}*\n${escapeMarkdown(description.text) || ''}${categories}`,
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
