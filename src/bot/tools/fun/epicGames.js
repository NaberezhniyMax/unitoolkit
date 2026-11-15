const { Markup } = require('telegraf');
const { escapeMarkdown } = require('../network/common/textSafety');
const { fetchJson, FunApiError } = require('./common/funApiClient');

const TOOL_NAME = 'epicGames';
const TITLE = '🎮 *Epic Games*';

// Официальный (недокументированный, но публичный и бесключевой) бэкенд витрины Epic
// Games Store — тот же, что использует сам store.epicgames.com для блока "Free Games".
const FREE_GAMES_URL = 'https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=ru&country=US&allowCountries=US';
// GraphQL-эндпоинт витрины (тот же, что дергает фронтенд store.epicgames.com) — используем
// его для скидок, так как отдельного бесключевого REST для "Deals" у Epic нет.
const GRAPHQL_URL = 'https://store.epicgames.com/graphql';
const DEALS_QUERY = `query searchStoreQuery($allowCountries: String, $category: String, $count: Int, $country: String!, $locale: String, $sortBy: String, $sortDir: String, $start: Int) {
  Catalog {
    searchStore(allowCountries: $allowCountries, category: $category, count: $count, country: $country, locale: $locale, sortBy: $sortBy, sortDir: $sortDir, start: $start) {
      elements {
        title
        urlSlug
        productSlug
        price(country: $country) {
          totalPrice {
            discountPrice
            originalPrice
            discount
            currencyCode
          }
        }
      }
    }
  }
}`;
const DEALS_SCAN_COUNT = 40;
const RESULTS_COUNT = 10;

function categoryKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔥 Скидки', 'fun:epic:cat:deals')],
    [Markup.button.callback('🎁 Бесплатные игры', 'fun:epic:cat:free')],
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

function resultKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('⬅ К категориям', 'fun:tool:epicGames')],
    [Markup.button.callback('⬅ В «Развлечения»', 'fun:home')],
  ]);
}

function buildStoreUrl(element) {
  const slug = (element.productSlug || element.urlSlug || '').replace(/\/home$/, '');
  return slug ? `https://store.epicgames.com/p/${slug}` : null;
}

function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
}

/** Скидки Epic Games без привязки к Telegram (для Mini App). */
async function fetchDealItems() {
  const payload = await fetchJson(GRAPHQL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: DEALS_QUERY,
      variables: { allowCountries: 'US', category: 'games/edition/base', count: DEALS_SCAN_COUNT, country: 'US', locale: 'ru', sortBy: 'relevance', sortDir: 'DESC', start: 0 },
    }),
  });
  const elements = payload?.data?.Catalog?.searchStore?.elements || [];
  const discounted = elements
    .filter((el) => el.price?.totalPrice && el.price.totalPrice.discount > 0 && el.price.totalPrice.discountPrice > 0)
    .sort((a, b) => b.price.totalPrice.discount - a.price.totalPrice.discount)
    .slice(0, RESULTS_COUNT);
  if (!discounted.length) throw new FunApiError('Скидок сейчас не нашлось.');

  return discounted.map((el) => {
    const price = el.price.totalPrice;
    const cur = price.currencyCode === 'USD' ? '$' : `${price.currencyCode || ''} `;
    return {
      title: String(el.title || 'Без названия'),
      price: `${cur}${(price.discountPrice / 100).toFixed(2)}`,
      oldPrice: `${cur}${(price.originalPrice / 100).toFixed(2)}`,
      discount: price.originalPrice > 0 ? Math.round((1 - price.discountPrice / price.originalPrice) * 100) : 0,
      url: buildStoreUrl(el) || '',
    };
  });
}

/** Бесплатные игры Epic: текущие раздачи и анонсы. */
async function fetchFreeItems() {
  const payload = await fetchJson(FREE_GAMES_URL);
  const elements = payload?.data?.Catalog?.searchStore?.elements || [];
  const freeNow = elements.filter(isCurrentlyFree);
  const upcoming = elements.filter((el) => !isCurrentlyFree(el) && getUpcomingOffer(el));
  if (!freeNow.length && !upcoming.length) throw new FunApiError('Сейчас нет данных о бесплатных играх.');

  const items = [];
  freeNow.forEach((el) => {
    const offer = (el.promotions?.promotionalOffers || []).flatMap((g) => g.promotionalOffers || [])[0];
    const until = offer ? formatDate(offer.endDate) : null;
    items.push({ title: String(el.title || 'Без названия'), price: 'Бесплатно', free: true, note: until ? `Успейте забрать до ${until}` : 'Бесплатно сейчас', url: buildStoreUrl(el) || '' });
  });
  upcoming.forEach((el) => {
    const offer = getUpcomingOffer(el);
    const from = offer ? formatDate(offer.startDate) : null;
    const to = offer ? formatDate(offer.endDate) : null;
    items.push({ title: String(el.title || 'Без названия'), price: '', upcoming: true, note: from && to ? `Станет бесплатной ${from} - ${to}` : 'Скоро', url: buildStoreUrl(el) || '' });
  });
  return items;
}

async function showCategoryMenu(ctx) {
  await ctx.editMessageText(`${TITLE}\n\nВыберите раздел:`, {
    parse_mode: 'Markdown',
    ...categoryKeyboard(),
  });
}

function formatDealItem(element) {
  const name = escapeMarkdown(element.title) || 'Без названия';
  const price = element.price?.totalPrice;
  const link = buildStoreUrl(element);
  const lines = [`🎮 *${name}*`];

  if (price) {
    const sale = (price.discountPrice / 100).toFixed(2);
    const original = (price.originalPrice / 100).toFixed(2);
    const percent = price.originalPrice > 0
      ? Math.round((1 - price.discountPrice / price.originalPrice) * 100)
      : 0;
    const currency = price.currencyCode === 'USD' ? '$' : `${price.currencyCode || ''} `;
    lines.push(`💰 ${currency}${sale} (было ${currency}${original}, −${percent}%)`);
  }

  if (link) lines.push(link);
  return lines.join('\n');
}

async function showDeals(ctx) {
  await ctx.editMessageText(`${TITLE}\n\n⏳ Загружаю скидки Epic Games...`, { parse_mode: 'Markdown' });

  try {
    const payload = await fetchJson(GRAPHQL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: DEALS_QUERY,
        variables: {
          allowCountries: 'US',
          category: 'games/edition/base',
          count: DEALS_SCAN_COUNT,
          country: 'US',
          locale: 'ru',
          sortBy: 'relevance',
          sortDir: 'DESC',
          start: 0,
        },
      }),
    });

    const elements = payload?.data?.Catalog?.searchStore?.elements || [];
    const discounted = elements
      .filter((el) => {
        const price = el.price?.totalPrice;
        return price && price.discount > 0 && price.discountPrice > 0;
      })
      .sort((a, b) => (b.price.totalPrice.discount) - (a.price.totalPrice.discount))
      .slice(0, RESULTS_COUNT);

    if (!discounted.length) throw new FunApiError('Скидок сейчас не нашлось.');

    const body = discounted.map(formatDealItem).join('\n\n');
    await ctx.editMessageText(`${TITLE}\n\n🔥 *Игры со скидками*\n\n${body}`, {
      parse_mode: 'Markdown',
      disable_web_page_preview: true,
      ...resultKeyboard(),
    });
  } catch (err) {
    const message = err instanceof FunApiError ? err.message : 'Не удалось получить скидки Epic Games.';
    await ctx.editMessageText(`${TITLE}\n\n❌ ${message}`, {
      parse_mode: 'Markdown',
      ...resultKeyboard(),
    });
  }
}

function isCurrentlyFree(element) {
  const price = element.price?.totalPrice;
  if (!price || price.discountPrice !== 0) return false;
  const offers = element.promotions?.promotionalOffers || [];
  const now = Date.now();
  return offers.some((group) => (group.promotionalOffers || []).some((offer) => {
    const start = new Date(offer.startDate).getTime();
    const end = new Date(offer.endDate).getTime();
    return start <= now && now <= end;
  }));
}

function getUpcomingOffer(element) {
  const offers = element.promotions?.upcomingPromotionalOffers || [];
  const offer = offers[0]?.promotionalOffers?.[0];
  return offer || null;
}

function formatFreeNowItem(element) {
  const name = escapeMarkdown(element.title) || 'Без названия';
  const link = buildStoreUrl(element);
  const offer = (element.promotions?.promotionalOffers || [])
    .flatMap((group) => group.promotionalOffers || [])[0];
  const until = offer ? formatDate(offer.endDate) : null;

  const lines = [`🎁 *${name}*`, '💰 Бесплатно сейчас'];
  if (until) lines.push(`⏰ Успейте забрать до ${until}`);
  if (link) lines.push(link);
  return lines.join('\n');
}

function formatUpcomingItem(element) {
  const name = escapeMarkdown(element.title) || 'Без названия';
  const link = buildStoreUrl(element);
  const offer = getUpcomingOffer(element);
  const from = offer ? formatDate(offer.startDate) : null;
  const to = offer ? formatDate(offer.endDate) : null;

  const lines = [`🔜 *${name}*`];
  if (from && to) lines.push(`📅 Станет бесплатной ${from} — ${to}`);
  if (link) lines.push(link);
  return lines.join('\n');
}

async function showFreeGames(ctx) {
  await ctx.editMessageText(`${TITLE}\n\n⏳ Загружаю бесплатные игры Epic Games...`, { parse_mode: 'Markdown' });

  try {
    const payload = await fetchJson(FREE_GAMES_URL);
    const elements = payload?.data?.Catalog?.searchStore?.elements || [];

    const freeNow = elements.filter(isCurrentlyFree);
    const upcoming = elements.filter((el) => !isCurrentlyFree(el) && getUpcomingOffer(el));

    if (!freeNow.length && !upcoming.length) throw new FunApiError('Сейчас нет данных о бесплатных играх.');

    const sections = [];
    if (freeNow.length) sections.push(freeNow.map(formatFreeNowItem).join('\n\n'));
    if (upcoming.length) sections.push(upcoming.map(formatUpcomingItem).join('\n\n'));

    await ctx.editMessageText(`${TITLE}\n\n🎁 *Текущие бесплатные игры*\n\n${sections.join('\n\n')}`, {
      parse_mode: 'Markdown',
      disable_web_page_preview: true,
      ...resultKeyboard(),
    });
  } catch (err) {
    const message = err instanceof FunApiError ? err.message : 'Не удалось получить бесплатные игры Epic Games.';
    await ctx.editMessageText(`${TITLE}\n\n❌ ${message}`, {
      parse_mode: 'Markdown',
      ...resultKeyboard(),
    });
  }
}

function registerActions(bot) {
  bot.action('fun:tool:epicGames', async (ctx) => {
    await ctx.answerCbQuery();
    await showCategoryMenu(ctx);
  });

  bot.action('fun:epic:cat:deals', async (ctx) => {
    await ctx.answerCbQuery();
    await showDeals(ctx);
  });

  bot.action('fun:epic:cat:free', async (ctx) => {
    await ctx.answerCbQuery();
    await showFreeGames(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, fetchDealItems, fetchFreeItems };
