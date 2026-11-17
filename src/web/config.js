const path = require('path');
const os = require('os');

// Настройки Mini App берутся из переменных окружения (.env бота).
//   WEBAPP_URL              публичный HTTPS-адрес Mini App (обязателен для кнопки в боте)
//   PORT / WEBAPP_PORT      порт HTTP-сервера (по умолчанию 3000)
//   WEBAPP_MAX_UPLOAD_MB    лимит размера загружаемого файла (по умолчанию 100)
//   WEBAPP_STORAGE_MINUTES  сколько минут хранятся результаты (по умолчанию 15)
//   WEBAPP_CONCURRENCY      сколько задач обрабатывается одновременно (по умолчанию 2)
//   WEBAPP_DEV_USER_ID      ТОЛЬКО для разработки: вход без Telegram под этим ID (игнорируется при NODE_ENV=production)
//   WEBAPP_SHORT_NAME       короткое имя Mini App в BotFather (для прямых ссылок-приглашений t.me/бот/имя?startapp=...)
//   WEBAPP_LINK_DEV / _LOG / _TOS / _PRIV  ссылки в профиле
//   APP_VERSION             версия, которую показывает профиль
function intEnv(name, fallback, min = 1) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= min ? Math.floor(value) : fallback;
}

function getConfig() {
  const production = process.env.NODE_ENV === 'production';
  return {
    port: intEnv('WEBAPP_PORT', intEnv('PORT', 3000)),
    url: String(process.env.WEBAPP_URL || '').replace(/\/+$/, ''),
    botToken: process.env.BOT_TOKEN || '',
    maxUploadMb: intEnv('WEBAPP_MAX_UPLOAD_MB', 100),
    storageMinutes: intEnv('WEBAPP_STORAGE_MINUTES', 15),
    concurrency: intEnv('WEBAPP_CONCURRENCY', 2),
    maxActivePerUser: 3,
    maxFilesPerTask: 10,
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
