/* const { backOnly } = require('../../keyboards/navigationKeyboard');
const { escapeMarkdown } = require('../network/common/textSafety');
const { fetchJson, FunApiError } = require('./common/funApiClient');

const TOOL_NAME = 'cheapShark';
const TITLE = '🏷 *Steam Sales*';
const STEAM_STORE_ID = '1';
const DEALS_COUNT = 10;
const API_URL = `https://www.cheapshark.com/api/1.0/deals?storeID=${STEAM_STORE_ID}&onSale=1&sortBy=Savings&pageSize=${DEALS_COUNT}`;

function formatDeal(deal) {
  const savings = Math.round(Number(deal.savings) || 0);
  const sale = Number(deal.salePrice).toFixed(2);
  const normal = Number(deal.normalPrice).toFixed(2);
  // Markdown (legacy, parse_mode: 'Markdown') не поддерживает зачёркивание — старую
  // цену просто помечаем словом "было", а не тильдами (которые вывелись бы буквально).
  return `🎮 *${escapeMarkdown(deal.title)}*\n💰 $${sale} (было $${normal}, −${savings}%)`;
}

async function showDeals(ctx) {
  await ctx.editMessageText(`${TITLE}\n\n⏳ Загружаю скидки Steam...`, { parse_mode: 'Markdown' });

  try {
    const deals = await fetchJson(API_URL);

    if (!Array.isArray(deals) || !deals.length) {
      throw new FunApiError('Скидки не найдены.');
    }

    const body = deals.map(formatDeal).join('\n\n');
    await ctx.editMessageText(`${TITLE}\n\n${body}`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
  } catch (err) {
    const message = err instanceof FunApiError ? err.message : 'Не удалось получить список скидок.';
    await ctx.editMessageText(`${TITLE}\n\n❌ ${message}`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
  }
}

function registerActions(bot) {
  bot.action('fun:tool:cheapShark', async (ctx) => {
    await ctx.answerCbQuery();
    await showDeals(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions };
*/