const { FunApiError } = require('../bot/tools/fun/common/funApiClient');

// Инструменты-"витрины" Mini App (Steam, Epic Games): интерфейс с вкладками рисует само приложение,
// а данные приходят отсюда обычным GET-запросом. Никаких задач и кнопки "Начать обработку".
// Вкладки описаны здесь, а их подписи дублируются в catalog.json (чтобы приложение нарисовало их до загрузки).

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map(); // ключ -> { at, items }

const lazy = (fn) => { let value; return () => { if (value === undefined) value = fn(); return value; }; };
const steam = lazy(() => require('../bot/tools/fun/steamSales'));
const epic = lazy(() => require('../bot/tools/fun/epicGames'));

const VIEWS = {
  steam: {
    tabs: {
      popular: () => steam().fetchCategoryItems('popular'),
      bigDiscounts: () => steam().fetchCategoryItems('bigDiscounts'),
      newReleases: () => steam().fetchCategoryItems('newReleases'),
      under10: () => steam().fetchCategoryItems('under10'),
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

/**
 * @returns {Promise<{ items: object[], cached: boolean }>}
 * @throws {Error} с пользовательским сообщением (FunApiError) либо 404-подобной ошибкой с полем status
 */
async function loadView(toolId, tab, { force = false } = {}) {
  const loader = VIEWS[toolId]?.tabs?.[tab];
  if (!loader) {
    const err = new Error('Вкладка не найдена.');
    err.status = 404;
    throw err;
  }
  const key = `${toolId}:${tab}`;
  const hit = cache.get(key);
  if (!force && hit && Date.now() - hit.at < CACHE_TTL_MS) return { items: hit.items, cached: true, at: hit.at };

  try {
    const items = await loader();
    cache.set(key, { at: Date.now(), items });
    return { items, cached: false, at: Date.now() };
  } catch (err) {
    // Витрина временно недоступна, а у нас есть старые данные - лучше показать их, чем ошибку.
    if (hit) return { items: hit.items, cached: true, stale: true, at: hit.at };
    if (err instanceof FunApiError) throw err;
    console.error(`view ${key} error:`, err.message);
    throw new FunApiError('Не удалось получить данные. Попробуйте позже.');
  }
}

module.exports = { hasView, loadView };
