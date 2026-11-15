const { Markup } = require('telegraf');
const { escapeMarkdown } = require('../network/common/textSafety');
const { fetchJson, FunApiError } = require('./common/funApiClient');

const TOOL_NAME = 'steamSales';
const TITLE = '🏷 *Steam Sales*';
// CheapShark периодически отвечает HTTP 400 на запросы со storeID/pageSize — вместо
// стороннего агрегатора используем официальный (хоть и недокументированный) Steam Store
// API, который не требует ключа и отдаёт те же витринные подборки, что и сайт store.steampowered.com.
const API_URL = 'https://store.steampowered.com/api/featuredcategories/?cc=us&l=russian';
const ITEMS_COUNT = 15;
const UNDER_PRICE_CENTS = 1000; // $10.00

const CATEGORIES = {
  popular: {
    label: '🔥 Популярные',
    sourceKey: 'top_sellers',
  },
  bigDiscounts: {
    label: '💰 Большие скидки',
    sourceKey: 'specials',
    sort: (a, b) => (b.discount_percent || 0) - (a.discount_percent || 0),
  },
  newReleases: {
    label: '🆕 Новинки',
    sourceKey: 'new_releases',
  },
  under10: {
    label: '🎯 Скидки до $10',
    sourceKey: 'specials',
    filter: (item) => typeof item.final_price === 'number' && item.final_price <= UNDER_PRICE_CENTS,
    sort: (a, b) => (b.discount_percent || 0) - (a.discount_percent || 0),
  },
};

function categoryKeyboard() {
  return Markup.inlineKeyboard([
    ...Object.entries(CATEGORIES).map(([key, cfg]) => [
      Markup.button.callback(cfg.label, `fun:steam:cat:${key}`),
    ]),
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

function resultKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('⬅ К категориям', 'fun:tool:steamSales')],
    [Markup.button.callback('⬅ В «Развлечения»', 'fun:home')],
  ]);
}

function formatPrice(item) {
  const currencyPrefix = item.currency === 'USD' ? '$' : `${item.currency || ''} `;

  if (item.final_price === 0) return '💰 Бесплатно';
  if (typeof item.final_price !== 'number') return '';

  const final = (item.final_price / 100).toFixed(2);

  if (item.discounted && item.discount_percent) {
    const original = (item.original_price / 100).toFixed(2);
    return `💰 ${currencyPrefix}${final} (было ${currencyPrefix}${original}, −${item.discount_percent}%)`;
  }

  return `💰 ${currencyPrefix}${final}`;
}

function formatItem(item) {
  const name = escapeMarkdown(item.name) || 'Без названия';
  const price = formatPrice(item);
  const link = item.id ? `https://store.steampowered.com/app/${item.id}` : null;
  const lines = [`🎮 *${name}*`];
  if (price) lines.push(price);
  if (link) lines.push(link);
  return lines.join('\n');
}

/** Позиции категории без привязки к Telegram: нужны и боту, и Mini App. */
async function fetchCategoryItems(categoryKey) {
  const config = CATEGORIES[categoryKey];
  if (!config) throw new FunApiError('Неизвестная категория.');

  const payload = await fetchJson(API_URL);
  const root = payload?.[config.sourceKey] ? payload : payload?.data;
  const section = root?.[config.sourceKey];
  let items = Array.isArray(section?.items) ? section.items : [];

  if (typeof config.filter === 'function') items = items.filter(config.filter);
  if (typeof config.sort === 'function') items = [...items].sort(config.sort);
  items = items.slice(0, ITEMS_COUNT);
  if (!items.length) throw new FunApiError('Ничего не нашлось в этой категории.');

  return items.map((item) => {
    const prefix = item.currency === 'USD' ? '$' : `${item.currency || ''} `;
    const final = typeof item.final_price === 'number' ? item.final_price : null;
    const discount = item.discounted ? Number(item.discount_percent) || 0 : 0;
    return {
      title: String(item.name || 'Без названия'),
      free: final === 0,
      price: final === null ? '' : (final === 0 ? 'Бесплатно' : `${prefix}${(final / 100).toFixed(2)}`),
      oldPrice: discount && typeof item.original_price === 'number' ? `${prefix}${(item.original_price / 100).toFixed(2)}` : '',
      discount,
      url: item.id ? `https://store.steampowered.com/app/${item.id}` : '',
    };
  });
}

async function showCategoryMenu(ctx) {
  await ctx.editMessageText(`${TITLE}\n\nВыберите категорию:`, {
    parse_mode: 'Markdown',
    ...categoryKeyboard(),
  });
}

async function showCategory(ctx, categoryKey) {
  const config = CATEGORIES[categoryKey];
  if (!config) return;

  await ctx.editMessageText(`${TITLE}\n\n⏳ Загружаю ${config.label.toLowerCase()}...`, { parse_mode: 'Markdown' });

  try {
    const payload = await fetchJson(API_URL);
    // Реальный Steam-эндпоинт отдаёт разделы прямо на верхнем уровне ответа,
    // но некоторые прокси/зеркала оборачивают их в поле data — проверяем оба варианта.
    const root = payload?.[config.sourceKey] ? payload : payload?.data;
    const section = root?.[config.sourceKey];
    let items = Array.isArray(section?.items) ? section.items : [];

    if (typeof config.filter === 'function') items = items.filter(config.filter);
    if (typeof config.sort === 'function') items = [...items].sort(config.sort);
    items = items.slice(0, ITEMS_COUNT);

    if (!items.length) throw new FunApiError('Ничего не нашлось в этой категории.');

    const body = items.map(formatItem).join('\n\n');
    await ctx.editMessageText(`${TITLE}\n\n${config.label}\n\n${body}`, {
      parse_mode: 'Markdown',
      disable_web_page_preview: true,
      ...resultKeyboard(),
    });
  } catch (err) {
    const message = err instanceof FunApiError ? err.message : 'Не удалось получить данные Steam.';
    await ctx.editMessageText(`${TITLE}\n\n❌ ${message}`, {
      parse_mode: 'Markdown',
      ...resultKeyboard(),
    });
  }
}

function registerActions(bot) {
  bot.action('fun:tool:steamSales', async (ctx) => {
    await ctx.answerCbQuery();
    await showCategoryMenu(ctx);
  });

  bot.action(/^fun:steam:cat:(popular|bigDiscounts|newReleases|under10)$/, async (ctx) => {
    await ctx.answerCbQuery();
    await showCategory(ctx, ctx.match[1]);
  });
}

module.exports = { TOOL_NAME, registerActions, fetchCategoryItems, CATEGORY_KEYS: Object.keys(CATEGORIES) };
