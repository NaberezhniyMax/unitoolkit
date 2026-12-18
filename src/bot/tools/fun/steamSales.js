const { Markup } = require('telegraf');
const { escapeMarkdown } = require('../network/common/textSafety');
const { fetchJson, FunApiError } = require('./common/funApiClient');

const TOOL_NAME = 'steamSales';
const TITLE = '🏷 *Steam Sales*';
// CheapShark периодически отвечает HTTP 400 на запросы со storeID/pageSize — вместо
// стороннего агрегатора используем официальный (хоть и недокументированный) Steam Store
// API, который не требует ключа и отдаёт те же витринные подборки, что и сайт store.steampowered.com.
const API_URL = 'https://store.steampowered.com/api/featuredcategories/?cc=us&l=russian';
const featuredUrl = (cc) => `https://store.steampowered.com/api/featuredcategories/?cc=${cc}&l=russian`;

// Валюты витрины Mini App: код региона Steam, символ и порог категории «дешёвые» (в единицах той же валюты).
const CURRENCIES = {
  usd: { cc: 'us', symbol: '$', code: 'USD', under: 10 },
  uah: { cc: 'ua', symbol: '₴', code: 'UAH', under: 400 },
};
const currencyOf = (key) => CURRENCIES[key] || CURRENCIES.usd;
const symbolFor = (code) => ({ USD: '$', UAH: '₴', EUR: '€' }[code] || `${code || ''} `);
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

const envInt = (name, fallback, min, max) => {
  const n = Number.parseInt(process.env[name], 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

// Полная выдача: до STEAM_MAX_ITEMS позиций на вкладку (по умолчанию 200, максимум 500).
const searchMax = () => envInt('STEAM_MAX_ITEMS', 200, 15, 500);
const SEARCH_URL = 'https://store.steampowered.com/search/results/';
const SEARCH_PAGE_SIZE = 100;
const SEARCH_MAX_PAGES = 6;
const searchFilters = (categoryKey, currency) => ({
  popular: { filter: 'topsellers' },
  bigDiscounts: { specials: '1' },
  newReleases: { filter: 'popularnew' },
  under10: { specials: '1', maxprice: String(currency.under) },
}[categoryKey]);

const decodeHtml = (s) => String(s || '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&')
  .replace(/<[^>]+>/g, '').trim();

/**
 * Разбор HTML-выдачи поиска Steam (search/results?infinite=1) в позиции витрины.
 * Цены берутся из data-price-final (центы), текст цены - как показывает магазин.
 * Экспортируется для тестов: вёрстка Steam меняется, разбор должен быть проверяемым.
 */
function parseSearchRows(html, symbol = '$') {
  const items = [];
  const chunks = String(html || '').split('<a href="').slice(1);
  for (const chunk of chunks) {
    if (!chunk.slice(0, 1500).includes('search_result_row')) continue;
    const href = chunk.slice(0, chunk.indexOf('"'));
    const title = decodeHtml((/<span class="title">([\s\S]*?)<\/span>/.exec(chunk) || [])[1]);
    if (!title || !/^https:\/\/store\.steampowered\.com\//.test(href)) continue;

    const finalCents = /data-price-final="(\d+)"/.exec(chunk);
    const discountAttr = /data-discount="(-?\d+)"/.exec(chunk);
    const discount = discountAttr ? Math.abs(Number(discountAttr[1])) : 0;
    const finalText = decodeHtml((/<div class="discount_final_price[^"]*">([\s\S]*?)<\/div>/.exec(chunk) || [])[1]);
    const originalText = decodeHtml((/<div class="discount_original_price">([\s\S]*?)<\/div>/.exec(chunk) || [])[1]);

    const cents = finalCents ? Number(finalCents[1]) : null;
    const free = cents === 0;
    items.push({
      title,
      free,
      price: free ? 'Бесплатно' : (finalText || (cents === null ? '' : `${symbol}${(cents / 100).toFixed(2)}`)),
      oldPrice: discount ? originalText : '',
      discount,
      priceNum: cents === null ? null : cents / 100,
      url: href.split('?')[0],
    });
  }
  return items;
}

async function fetchFeaturedItems(categoryKey, currency = CURRENCIES.usd) {
  const config = CATEGORIES[categoryKey];
  const payload = await fetchJson(featuredUrl(currency.cc));
  const root = payload?.[config.sourceKey] ? payload : payload?.data;
  const section = root?.[config.sourceKey];
  let items = Array.isArray(section?.items) ? section.items : [];

  if (categoryKey === 'under10') items = items.filter((item) => typeof item.final_price === 'number' && item.final_price <= currency.under * 100);
  else if (typeof config.filter === 'function') items = items.filter(config.filter);
  if (typeof config.sort === 'function') items = [...items].sort(config.sort);
  if (!items.length) throw new FunApiError('Ничего не нашлось в этой категории.');

  return items.map((item) => {
    const prefix = symbolFor(item.currency || currency.code);
    const final = typeof item.final_price === 'number' ? item.final_price : null;
    const discount = item.discounted ? Number(item.discount_percent) || 0 : 0;
    return {
      title: String(item.name || 'Без названия'),
      free: final === 0,
      price: final === null ? '' : (final === 0 ? 'Бесплатно' : `${prefix}${(final / 100).toFixed(2)}`),
      oldPrice: discount && typeof item.original_price === 'number' ? `${prefix}${(item.original_price / 100).toFixed(2)}` : '',
      discount,
      priceNum: final === null ? null : final / 100,
      url: item.id ? `https://store.steampowered.com/app/${item.id}` : '',
    };
  });
}

/**
 * Позиции категории без привязки к Telegram: нужны Mini App (полный список, без лимита в 15 позиций).
 * Основной источник - поиск Steam (страницы по 100); если он недоступен или ответил иначе, чем ожидалось,
 * берём короткую витрину featuredcategories, чтобы раздел не оставался пустым.
 */
async function fetchCategoryItems(categoryKey, { max = searchMax(), currency: currencyKey = 'usd' } = {}) {
  const config = CATEGORIES[categoryKey];
  if (!config) throw new FunApiError('Неизвестная категория.');
  const currency = currencyOf(currencyKey);

  const all = [];
  const seen = new Set();
  try {
    for (let page = 0; page < SEARCH_MAX_PAGES && all.length < max; page += 1) {
      const query = new URLSearchParams({
        query: '', start: String(page * SEARCH_PAGE_SIZE), count: String(SEARCH_PAGE_SIZE), cc: currency.cc, l: 'russian', infinite: '1', ...searchFilters(categoryKey, currency),
      });
      // eslint-disable-next-line no-await-in-loop
      const payload = await fetchJson(`${SEARCH_URL}?${query}`, { timeoutMs: 12000 });
      const rows = parseSearchRows(payload?.results_html, currency.symbol);
      if (!rows.length) break;
      rows.forEach((row) => { if (row.url && !seen.has(row.url)) { seen.add(row.url); all.push(row); } });
      const total = Number(payload?.total_count);
      if (Number.isFinite(total) && (page + 1) * SEARCH_PAGE_SIZE >= total) break;
    }
  } catch (err) {
    if (!all.length) console.warn(`steam search failed (${categoryKey}), fallback to featured:`, err.message);
  }
  if (all.length) return all.slice(0, max);
  return fetchFeaturedItems(categoryKey, currency);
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

module.exports = { TOOL_NAME, registerActions, fetchCategoryItems, parseSearchRows, CURRENCIES, CATEGORY_KEYS: Object.keys(CATEGORIES) };
