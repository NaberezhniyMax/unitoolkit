const path = require('path');
const os = require('os');
const { getLimit } = require('../utils/limitsStore');

// Настройки Mini App берутся из переменных окружения (.env бота).
//   WEBAPP_URL              публичный HTTPS-адрес Mini App (обязателен для кнопки в боте)
//   PORT / WEBAPP_PORT      порт HTTP-сервера (по умолчанию 3000)
//   WEBAPP_MAX_UPLOAD_MB    лимит размера загружаемого файла (по умолчанию 100)
//   WEBAPP_PREMIUM_MAX_UPLOAD_MB  то же для Premium (по умолчанию 500)
//   WEBAPP_STORAGE_MINUTES  сколько минут хранятся результаты (по умолчанию 15)
//   WEBAPP_MAX_FILES_PER_TASK / WEBAPP_PREMIUM_MAX_FILES_PER_TASK  файлов в задаче для обычных / Premium (10 / 20)
//   WEBAPP_PREMIUM_STORAGE_MINUTES  сколько минут хранятся результаты у Premium (по умолчанию 60)
//   WEBAPP_MAX_ACTIVE_PER_USER  одновременных задач на пользователя (3)
//   WEBAPP_MAX_REQUEST_MB   необязательно: потолок размера ВСЕГО запроса загрузки (все файлы вместе).
//                           По умолчанию = самый большой лимит файла * 2 (+2 МБ служебных).

// Идентификатор сборки: меняется при каждом запуске сервера (деплое). Нужен для обхода кэша WebView и для диагностики "старой версии".
const BUILD_ID = process.env.APP_BUILD || Date.now().toString(36);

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
    premiumMaxFilesPerTask: getLimit('premiumMaxFilesPerTask'),
    premiumStorageMinutes: getLimit('premiumStorageMinutes'),
    maxRequestMbOverride: intEnv('WEBAPP_MAX_REQUEST_MB', 0, 0) || null,
    premiumStars: intEnv('PREMIUM_STARS_PRICE', 150),
    bankJarUrl: /^https:\/\/[^\s"'<>]+$/.test(String(process.env.BANK_JAR_URL || '')) ? String(process.env.BANK_JAR_URL) : null,
    bankPrice: intEnv('PREMIUM_BANK_PRICE', 100),
    bankCurrency: String(process.env.PREMIUM_BANK_CURRENCY || 'UAH').trim().toUpperCase().slice(0, 5) || 'UAH',
    donateAmounts: donateAmounts(),
    donateLinks: donateLinks(),
    authMaxAgeSec: 24 * 60 * 60,
    devUserId: !production && process.env.WEBAPP_DEV_USER_ID ? Number(process.env.WEBAPP_DEV_USER_ID) : null,
    production,
    trustProxy: process.env.WEBAPP_TRUST_PROXY !== '0',
    version: process.env.APP_VERSION || '1.0.0',
    build: BUILD_ID,
    // Вход из обычного браузера через Telegram Login Widget. Выключить: WEBAPP_BROWSER_LOGIN=0.
    browserLogin: process.env.WEBAPP_BROWSER_LOGIN !== '0',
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
