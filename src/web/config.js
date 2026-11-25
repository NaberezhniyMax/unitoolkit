const path = require('path');
const os = require('os');
const { getLimit } = require('../utils/limitsStore');

// Настройки Mini App берутся из переменных окружения (.env бота).
//   WEBAPP_URL              публичный HTTPS-адрес Mini App (обязателен для кнопки в боте)
//   PORT / WEBAPP_PORT      порт HTTP-сервера (по умолчанию 3000)
//   WEBAPP_MAX_UPLOAD_MB    лимит размера загружаемого файла (по умолчанию 100)
//   WEBAPP_PREMIUM_MAX_UPLOAD_MB  то же для Premium (по умолчанию 500)
//   WEBAPP_STORAGE_MINUTES  сколько минут хранятся результаты (по умолчанию 15)
//   WEBAPP_MAX_FILES_PER_TASK / WEBAPP_MAX_ACTIVE_PER_USER  файлов в задаче / одновременных задач (10 / 3)
//   WEBAPP_MAX_REQUEST_MB   необязательно: потолок размера ВСЕГО запроса загрузки (все файлы вместе).
//                           По умолчанию = самый большой лимит файла * 2 (+2 МБ служебных).
//                           Это же значение скрипт scripts/sync-nginx-limits.js записывает в nginx (client_max_body_size).
//   Значения из первых пяти строк можно менять из админ-панели (Лимиты) без перезапуска: админка важнее .env.
//   WEBAPP_CONCURRENCY      сколько задач обрабатывается одновременно (по умолчанию 2)
//   PREMIUM_STARS_PRICE     цена Premium в Telegram Stars за 30 дней (по умолчанию 150)
//   DONATE_STARS_AMOUNTS    быстрые суммы доната в Stars через запятую (по умолчанию 50,100,250,500)
//   WEBAPP_DONATE_LINKS     JSON-массив внешних ссылок для доната: [{"title":"Monobank","url":"https://..."}]
//   WEBAPP_DEV_USER_ID      ТОЛЬКО для разработки: вход без Telegram под этим ID (игнорируется при NODE_ENV=production)
//   WEBAPP_SHORT_NAME       короткое имя Mini App в BotFather (для прямых ссылок-приглашений t.me/бот/имя?startapp=...)
//   WEBAPP_LINK_DEV / _LOG / _TOS / _PRIV  ссылки в профиле
//   APP_VERSION             версия, которую показывает профиль
function intEnv(name, fallback, min = 1) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= min ? Math.floor(value) : fallback;
}

function donateAmounts() {
  const list = String(process.env.DONATE_STARS_AMOUNTS || '50,100,250,500').split(/[\s,;]+/).map(Number)
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 10000);
  return list.length ? [...new Set(list)].slice(0, 6) : [50, 100, 250, 500];
}

/** Внешние ссылки для доната из .env. Принимаются только https-адреса. */
function donateLinks() {
  try {
    const parsed = JSON.parse(process.env.WEBAPP_DONATE_LINKS || '[]');
    return (Array.isArray(parsed) ? parsed : [])
      .filter((l) => l && typeof l.title === 'string' && /^https:\/\/[^\s"'<>]+$/.test(String(l.url || '')))
      .slice(0, 5)
      .map((l) => ({ title: l.title.slice(0, 40), url: l.url }));
  } catch (err) {
    console.warn('⚠️ WEBAPP_DONATE_LINKS: некорректный JSON, ссылки доната отключены.');
    return [];
  }
}

function getConfig() {
  const production = process.env.NODE_ENV === 'production';
  return {
    port: intEnv('WEBAPP_PORT', intEnv('PORT', 3000)),
    url: String(process.env.WEBAPP_URL || '').replace(/\/+$/, ''),
    botToken: process.env.BOT_TOKEN || '',
    // Лимиты читаются при КАЖДОМ вызове getConfig(): так правка в админ-панели действует сразу.
    maxUploadMb: getLimit('maxUploadMb'),
    premiumMaxUploadMb: getLimit('premiumMaxUploadMb'),
    storageMinutes: getLimit('storageMinutes'),
    concurrency: intEnv('WEBAPP_CONCURRENCY', 2),
    maxActivePerUser: getLimit('maxActivePerUser'),
    maxFilesPerTask: getLimit('maxFilesPerTask'),
    maxRequestMbOverride: intEnv('WEBAPP_MAX_REQUEST_MB', 0, 0) || null,
    premiumStars: intEnv('PREMIUM_STARS_PRICE', 150),
    donateAmounts: donateAmounts(),
    donateLinks: donateLinks(),
    authMaxAgeSec: 24 * 60 * 60,
    devUserId: !production && process.env.WEBAPP_DEV_USER_ID ? Number(process.env.WEBAPP_DEV_USER_ID) : null,
    production,
    trustProxy: process.env.WEBAPP_TRUST_PROXY !== '0',
    version: process.env.APP_VERSION || '1.0.0',
    links: {
      // По умолчанию - те же ссылки, что в настройках бота (bot/keyboards/settingsKeyboard.js).
      dev: process.env.WEBAPP_LINK_DEV || 'https://telegra.ph/DevBlog-08-11',
      log: process.env.WEBAPP_LINK_LOG || 'https://telegra.ph/Changelog-08-15-12',
      tos: process.env.WEBAPP_LINK_TOS || 'https://telegra.ph/Terms-of-Service-Toolkit-08-11',
      priv: process.env.WEBAPP_LINK_PRIV || 'https://telegra.ph/Privacy-Policy-Toolkit-08-11',
    },
    tasksDir: path.join(os.tmpdir(), 'toolkit-web'),
    publicDir: path.join(__dirname, 'public'),
  };
}

module.exports = { getConfig };
