const { Markup } = require('telegraf');
const store = require('../utils/epicSubscriptionStore');

// Фоновая проверка бесплатных раздач Epic Games и рассылка подписчикам.
//
// Схема:
//   таймер (EPIC_FREE_CHECK_MIN, по умолчанию 30 мин)
//     -> fetchCurrentFreeOffers()  - текущие раздачи со структурой { key, title, endDate, url }
//     -> новые = те, чьего key нет в epic_seen_offers
//     -> ключ записывается ДО рассылки (при сбое лучше пропустить повтор, чем разослать дважды после перезапуска)
//     -> каждому подписчику уходит сообщение с кнопками «Забрать» и «Отписаться», пауза между отправками (лимит Telegram ~30 сообщений/с)
//     -> если пользователь заблокировал бота или удалил аккаунт - подписка снимается автоматически.
// Первый запуск на пустой базе только запоминает текущие раздачи и никого не уведомляет:
// иначе при деплое все подписчики получили бы уведомление о раздаче, которая идёт уже несколько дней.

const DEFAULT_INTERVAL_MIN = 30;
const FIRST_RUN_DELAY_MS = 30 * 1000;
const SEND_PAUSE_MS = 60;
const DEAD_CHAT = /bot was blocked|user is deactivated|chat not found|bot can't initiate|forbidden/i;

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function intervalMs() {
  const n = Number.parseInt(process.env.EPIC_FREE_CHECK_MIN, 10);
  return (Number.isFinite(n) ? Math.min(360, Math.max(5, n)) : DEFAULT_INTERVAL_MIN) * 60 * 1000;
}

function formatDate(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Kyiv' });
}

/** Текст без parse_mode: название игры приходит из сети, разметка не нужна и не опасна. */
function buildMessage(offer) {
  const until = offer.endDate ? formatDate(offer.endDate) : null;
  return [
    '🎁 Новая бесплатная раздача в Epic Games',
    '',
    offer.title,
    until ? `⏰ Забрать можно до ${until}` : '⏰ Раздача идёт прямо сейчас',
  ].join('\n');
}

function buildKeyboard(offer) {
  const rows = [];
  if (/^https:\/\//.test(offer.url)) rows.push([Markup.button.url('🎮 Забрать в Epic Games', offer.url)]);
  rows.push([Markup.button.callback('🔕 Отписаться', 'fun:epic:unsub')]);
  return Markup.inlineKeyboard(rows);
}

/**
 * Рассылает одну раздачу всем подписчикам.
 * @returns {Promise<{ sent: number, removed: number, failed: number }>}
 */
async function broadcastOffer(telegram, offer) {
  const stats = { sent: 0, removed: 0, failed: 0 };
  const text = buildMessage(offer);
  const extra = buildKeyboard(offer);
  for (const userId of store.listSubscriberIds()) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await telegram.sendMessage(userId, text, { ...extra, disable_web_page_preview: true });
      store.touchNotified(userId);
      stats.sent += 1;
    } catch (err) {
      const message = String(err?.response?.description || err?.message || '');
      if (err?.response?.error_code === 403 || DEAD_CHAT.test(message)) {
        store.unsubscribe(userId);
        stats.removed += 1;
      } else if (err?.response?.error_code === 429) {
        // Telegram просит притормозить: ждём указанное время и пробуем этого же пользователя ещё раз.
        // eslint-disable-next-line no-await-in-loop
        await wait(((err.response.parameters?.retry_after) || 2) * 1000);
        try {
          // eslint-disable-next-line no-await-in-loop
          await telegram.sendMessage(userId, text, { ...extra, disable_web_page_preview: true });
          stats.sent += 1;
        } catch (retryErr) { stats.failed += 1; }
      } else {
        stats.failed += 1;
        console.error('epic notify failed:', message);
      }
    }
    // eslint-disable-next-line no-await-in-loop
    await wait(SEND_PAUSE_MS);
  }
  return stats;
}

let running = false;

/**
 * Один проход проверки. Вынесен отдельно от таймера, чтобы его можно было вызвать вручную и проверить тестом.
 * @param {{ telegram: object }} bot
 * @param {() => Promise<object[]>} fetchOffers
 */
async function checkOnce(bot, fetchOffers) {
  if (running) return { skipped: true };
  running = true;
  try {
    const offers = await fetchOffers();
    const firstRun = store.seenCount() === 0;
    const fresh = offers.filter((offer) => !store.hasSeenOffer(offer.key));
    fresh.forEach((offer) => store.markOfferSeen(offer.key, offer.title));
    if (firstRun) return { baseline: fresh.length };

    const results = [];
    for (const offer of fresh) {
      // eslint-disable-next-line no-await-in-loop
      results.push({ title: offer.title, ...(await broadcastOffer(bot.telegram, offer)) });
    }
    if (results.length) console.log('Epic: разослано', JSON.stringify(results));
    return { notified: results };
  } finally {
    running = false;
  }
}

function startEpicFreeWatcher(bot) {
  const { fetchCurrentFreeOffers } = require('../bot/tools/fun/epicGames');
  const { loadCatalog, isToolEnabled } = require('../web/catalog');

  const tick = async () => {
    // Раздел выключен администратором - рассылку тоже не ведём (но раздачи не помечаем увиденными: проверка продолжится после включения).
    const tool = loadCatalog().byId.get('epic');
    if (tool && !isToolEnabled(tool)) return;
    try {
      await checkOnce(bot, fetchCurrentFreeOffers);
      store.purgeOldOffers();
    } catch (err) {
      console.error('Epic watcher error:', err.message);
    }
  };

  setTimeout(tick, FIRST_RUN_DELAY_MS).unref();
  setInterval(tick, intervalMs()).unref();
}

module.exports = { startEpicFreeWatcher, checkOnce, broadcastOffer, buildMessage };
