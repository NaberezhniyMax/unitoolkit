const { FunApiError } = require('../bot/tools/fun/common/funApiClient');

// Инструменты-"витрины" Mini App (Steam, Epic Games): интерфейс с вкладками рисует само приложение,
// а данные приходят отсюда обычным GET-запросом. Никаких задач и кнопки "Начать обработку".
// Вкладки описаны здесь, а их подписи дублируются в catalog.json (чтобы приложение нарисовало их до загрузки).

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map(); // ключ -> { at, items } (весь список вкладки; сортировка и страницы считаются из него)
const PAGE_SIZE = 30;
const MAX_PAGE_SIZE = 100;
const SORTS = new Set(['default', 'priceAsc', 'priceDesc', 'discount', 'name']);
const CURRENCY_VIEWS = new Set(['steam']); // витрины, где можно выбрать валюту (у Epic цены не переключаются)
const CURRENCIES = new Set(['usd', 'uah']);

const lazy = (fn) => { let value; return () => { if (value === undefined) value = fn(); return value; }; };
const steam = lazy(() => require('../bot/tools/fun/steamSales'));
const epic = lazy(() => require('../bot/tools/fun/epicGames'));

const VIEWS = {
  steam: {
    tabs: {
      popular: (o) => steam().fetchCategoryItems('popular', { currency: o.currency }),
      bigDiscounts: (o) => steam().fetchCategoryItems('bigDiscounts', { currency: o.currency }),
      newReleases: (o) => steam().fetchCategoryItems('newReleases', { currency: o.currency }),
      under10: (o) => steam().fetchCategoryItems('under10', { currency: o.currency }),
    },
  },
  epic: {
    tabs: {
      deals: () => epic().fetchDealItems(),
      free: () => epic().fetchFreeItems(),
    },
  },
};

function hasView(toolId) {
  return Boolean(VIEWS[toolId]);
}

/** Позиции без цены (анонсы) всегда в конце, при любой сортировке по цене. */
function sortItems(items, sort) {
  if (sort === 'default' || !SORTS.has(sort)) return items;
  const list = [...items];
  const price = (it) => (typeof it.priceNum === 'number' ? it.priceNum : null);
  if (sort === 'name') return list.sort((a, b) => String(a.title).localeCompare(String(b.title), 'ru'));
  if (sort === 'discount') return list.sort((a, b) => (Number(b.discount) || 0) - (Number(a.discount) || 0));
  return list.sort((a, b) => {
    const pa = price(a);
    const pb = price(b);
    if (pa === null && pb === null) return 0;
    if (pa === null) return 1;
    if (pb === null) return -1;
    return sort === 'priceAsc' ? pa - pb : pb - pa;
  });
}

/**
 * @param {{ force?: boolean, sort?: string, offset?: number, limit?: number }} options
 * @returns {Promise<{ items: object[], total: number, offset: number, hasMore: boolean, sort: string, currency: string, cached: boolean, at: number, stale?: boolean }>}
 * @throws {Error} с пользовательским сообщением (FunApiError) либо 404-подобной ошибкой с полем status
 */
async function loadView(toolId, tab, { force = false, sort = 'default', offset = 0, limit = PAGE_SIZE, currency = 'usd' } = {}) {
  const loader = VIEWS[toolId]?.tabs?.[tab];
  if (!loader) {
    const err = new Error('Вкладка не найдена.');
    err.status = 404;
    throw err;
  }
  const cur = CURRENCY_VIEWS.has(toolId) && CURRENCIES.has(currency) ? currency : 'usd';
  const key = `${toolId}:${tab}:${cur}`;
  const hit = cache.get(key);
  let entry = hit;
  let cached = true;
  let stale = false;

  if (force || !hit || Date.now() - hit.at >= CACHE_TTL_MS) {
    try {
      entry = { at: Date.now(), items: await loader({ currency: cur }) };
      cache.set(key, entry);
      cached = false;
    } catch (err) {
      // Витрина временно недоступна, а у нас есть старые данные - лучше показать их, чем ошибку.
      if (!hit) {
        if (err instanceof FunApiError) throw err;
        console.error(`view ${key} error:`, err.message);
        throw new FunApiError('Не удалось получить данные. Попробуйте позже.');
      }
      stale = true;
    }
  }

  const mode = SORTS.has(sort) ? sort : 'default';
  const from = Math.max(0, Number.parseInt(offset, 10) || 0);
  const size = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.parseInt(limit, 10) || PAGE_SIZE));
  const sorted = sortItems(entry.items, mode);
  return {
    items: sorted.slice(from, from + size),
    total: sorted.length,
    offset: from,
    hasMore: from + size < sorted.length,
    sort: mode,
    currency: cur,
    cached,
    stale,
    at: entry.at,
  };
}

module.exports = { hasView, loadView, sortItems };
