const express = require('express');
const path = require('path');
const { getConfig } = require('./config');
const { checkNginx } = require('./nginxSync');
const { authMiddleware } = require('./auth');
const { createApiRouter, createDownloadRouter } = require('./routes/api');
const { createAdminRouter } = require('./routes/admin');
const { startTaskSystem, stopTaskSystem } = require('./tasks');
const { rateLimit } = require('./rateLimit');
const { createVersionedAssets } = require('./assetVersioning');
const { createBrowserLoginRouter } = require('./browserLogin');

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://telegram.org",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://t.me https://*.telegram.org https://*.cdn-telegram.org https://*.telesco.pe",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "font-src 'self'",
  // кнопка Telegram Login Widget (вход из обычного браузера) рисуется iframe с oauth.telegram.org
  'frame-src https://oauth.telegram.org',
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  // Mini App открывается внутри клиентов Telegram (iframe в Telegram Web)
  'frame-ancestors https://web.telegram.org https://*.telegram.org https://telegram.org',
].join('; ');

// 'self' в connect-src для WebSocket поддерживают не все WebView Telegram (старые Safari/Chromium блокируют wss://тот-же-хост),
// поэтому адрес сокета добавляется явно. Host берётся из запроса и проверяется, чтобы в заголовок не попало лишнего.
function cspFor(req) {
  const host = String(req.headers.host || '');
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return CSP;
  return CSP.replace("connect-src 'self'", `connect-src 'self' wss://${host} ws://${host}`);
}

function securityHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', cspFor(req));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), clipboard-read=(self), clipboard-write=(self)');
  next();
}

function createApp(bot) {
  const cfg = getConfig();
  const app = express();
  app.disable('x-powered-by');
  if (cfg.trustProxy) app.set('trust proxy', 1); // за Fly.io / nginx / Cloudflare IP берётся из X-Forwarded-For

  app.use(securityHeaders);
  app.get('/healthz', (req, res) => res.json({ ok: true }));

  // Скачивание результатов: подписанные ссылки, без заголовка авторизации (см. auth.signDownload).
  app.use('/api', createDownloadRouter());

  // Все остальные эндпоинты API - только с валидной подписью Telegram initData.
  const ipLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, key: (req) => `ip:${req.ip}`, message: 'Слишком много запросов.' });
  const userLimiter = rateLimit({ windowMs: 60 * 1000, max: 300, key: (req) => `user:${req.auth.user.id}`, message: 'Слишком много запросов. Подождите минуту.' });

  // JSON разбирается ПОСЛЕ авторизации: аноним не может заставить сервер читать большое тело.
  // Для списков контента игр (до 5000 элементов) лимит выше, чем для остальных запросов.
  const jsonParsers = { small: express.json({ limit: '200kb' }), large: express.json({ limit: '2mb' }) };
  const parseJson = (req, res, next) => (req.path.startsWith('/admin/content/') ? jsonParsers.large : jsonParsers.small)(req, res, next);
  // Вход из браузера: публичные эндпоинты до авторизации (проверка подписи Telegram - внутри).
  app.use('/api', createBrowserLoginRouter(() => bot?.botInfo?.username || process.env.BOT_USERNAME, ipLimiter));

  app.use('/api', ipLimiter, authMiddleware, userLimiter, parseJson);
  app.use('/api/admin', createAdminRouter(bot));
  app.use('/api', createApiRouter(bot));

  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found', message: 'Метод не найден.' }));

  // index.html и js-модули отдаются с ?v=<сборка> в адресах (см. assetVersioning.js): после деплоя WebView Telegram не может
  // показать старую версию из своего кэша. Остальная статика - ниже.
  app.use('/app', createVersionedAssets(cfg.publicDir, cfg.build));

  // Статика Mini App. no-cache + ETag: обновления приложения подхватываются сразу после деплоя.
  app.use('/app', express.static(cfg.publicDir, {
    etag: false,
    maxAge: 0,
    setHeaders: (res, file) => {
      // no-store нужен для старых Telegram WebView: no-cache иногда всё равно сохраняет
      // JS-модули и при обновлении релиза пользователь продолжает видеть старый интерфейс.
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      if (file.endsWith('.json')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    },
  }));
  app.get('/', (req, res) => res.redirect(302, '/app/'));

  // Единый обработчик ошибок: наружу - только безопасное сообщение.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'too_large', message: 'Слишком большой запрос.' });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_json', message: 'Некорректный JSON.' });
    console.error('web error:', err);
    return res.status(500).json({ error: 'server_error', message: 'Внутренняя ошибка сервера.' });
  });

  return app;
}

/** Запускает HTTP-сервер Mini App рядом с ботом. Возвращает http.Server. */
async function startWebServer(bot) {
  const cfg = getConfig();
  if (!cfg.botToken) console.warn('⚠️ Mini App: BOT_TOKEN не задан.');
  if (cfg.devUserId) console.warn(`⚠️ Mini App: включён режим разработки`);

  require('./stakes').refundOrphans();
  await startTaskSystem(bot);
  require('./routes/crash').startCrashSweeper(); // закрывает раунды Crash, завершившиеся без участия игрока
  const app = createApp(bot);

  return new Promise((resolve, reject) => {
    const server = app.listen(cfg.port, () => {
      console.log(`📱 Mini App: http://localhost:${cfg.port}/app/${cfg.url ? `  (публичный адрес: ${cfg.url}/app/)` : ''}`);
      warnIfNginxMismatch();
      // Исключение внутри этого колбэка уронило бы весь процесс (uncaughtException), поэтому покер стартует под try/catch:
      // при сбое покера бот и остальной Mini App продолжают работать.
      try {
        require('./poker/boot').start(bot, server); // покер: схема, WebSocket /ws, возврат стеков после аварийной остановки
      } catch (err) {
        console.error('Покер не запустился:', err);
      }
      resolve(server);
    });
    server.on('error', reject);
    server.requestTimeout = 0; // загрузка больших файлов не должна обрываться по таймауту запроса
    server.headersTimeout = 30 * 1000;
  });
}

/** Лимиты приложения и nginx должны совпадать: иначе большие загрузки обрываются 413 от nginx без объяснений. Только предупреждение, запуск не блокируется. */
function warnIfNginxMismatch() {
  checkNginx().then((state) => {
    if (state.ok === false) {
      console.warn(`⚠️ nginx (${state.path}) пропускает запрос до ${state.unlimited ? '∞' : state.nginxMb} МБ, а лимиты приложения требуют ${state.requiredMb} МБ. Выполните: node src/scripts/sync-nginx-limits.js --write --reload`);
    }
  }).catch(() => {});
}

function stopWebServer(server) {
  stopTaskSystem();
  try { require('./poker/boot').stop(); } catch (err) { console.error('poker stop error:', err.message); } // возвращает фишки со столов на баланс
  if (server) server.close();
}

module.exports = { createApp, startWebServer, stopWebServer };
