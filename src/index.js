require('dotenv').config();
const https = require('https');
const { Telegraf, session } = require('telegraf');

const { registerStartCommand } = require('./bot/commands/start');
const { registerHelpCommand } = require('./bot/commands/help');
const { registerMainMenuHandlers } = require('./bot/handlers/mainMenuHandler');
const { registerSettingsHandlers } = require('./bot/handlers/settingsHandler');
const { registerDeveloperHandlers } = require('./bot/handlers/developerHandler');
const { registerDocumentsHandlers } = require('./bot/handlers/documentsHandler');
const { registerMediaHandlers } = require('./bot/handlers/mediaHandler');
const { registerNetworkHandlers } = require('./bot/handlers/networkHandler');
const { registerFunHandlers } = require('./bot/handlers/funHandler');
const { registerUtilitiesHandlers } = require('./bot/handlers/utilitiesHandler');
const { registerAdminHandlers } = require('./bot/handlers/adminHandler');
const { registerTextInputRouter } = require('./bot/handlers/textInputRouter');
const { registerDocumentInputRouter } = require('./bot/handlers/documentInputRouter');
const { registerPendingInputHooks } = require('./bot/handlers/pendingInputHook');
const { autoDeleteMiddleware } = require('./bot/middlewares/autoDeleteMiddleware');
const { createAntiFloodMiddleware } = require('./bot/middlewares/antiFloodMiddleware');
const { registerTextCommands } = require('./bot/commands/textCommands');
const { isAdminCtx } = require('./utils/admins');
const { touchActivity } = require('./utils/economyStore');
const { recordActions } = require('./utils/actionRegistry');
const { startWebServer, stopWebServer } = require('./web/server');
const { registerPayments } = require('./web/payments');
const { chatFilesMiddleware, registerMiniAppCommands, isMiniAppEnabled, webAppUrl } = require('./web/botIntegration');
const { createDefaultSession, trackUserAction } = require('./utils/session');
const { trackUser } = require('./utils/userStore');
const { logError, installConsoleCapture, purgeOldErrors } = require('./utils/errorLogStore');
const { runWithContext } = require('./utils/errorContext');
const { closeDb } = require('./utils/db');
const { isSectionEnabled } = require('./utils/toolAvailability');
const { disabledToolForAction, disabledMessage } = require('./web/toolGate');

const token = process.env.BOT_TOKEN;

if (!token) {
  console.error('❌ BOT_TOKEN не найден. Добавьте его в файл .env (см. .env.example).');
  process.exit(1);
}

// Все console.error(..., err) из инструментов попадают в журнал ошибок админ-панели.
installConsoleCapture();

// Пустой "reason:" в ошибках вида "request to https://api.telegram.org/... failed, reason:" - это AggregateError Node 20+,
// когда и IPv6, и IPv4-соединение с api.telegram.org не удались (на многих VPS IPv6 "есть, но не ходит").
// Принудительно ходим к Telegram по IPv4; отключается переменной TELEGRAM_IPV4=0.
const telegramAgent = new https.Agent({ keepAlive: true, keepAliveMsecs: 10000, ...(process.env.TELEGRAM_IPV4 === '0' ? {} : { family: 4 }) });
const bot = new Telegraf(token, { telegram: { agent: telegramAgent } });
recordActions(bot); // реестр bot.action: нужен Mini App и deep link t_<tool>

// Контекст апдейта (пользователь, раздел) нужен журналу ошибок и счётчику операций в любом
// месте кода - в том числе там, куда ctx не передаётся. Стоит ПЕРВЫМ, чтобы покрыть все middleware.
bot.use((ctx, next) => runWithContext(ctx, next));

// Платежи Telegram Stars (Premium и донаты): на pre_checkout_query нужно ответить за 10 секунд,
// поэтому обработчик стоит до антифлуда и сессии.
registerPayments(bot);

// Защита от флуда стоит ДО сессии и записи в базу: заспамленные апдейты отсекаются
// максимально рано и не нагружают ни хранилище, ни обработчики.
bot.use(createAntiFloodMiddleware());

// Сессия хранит состояние текущего инструмента, профиль и пользовательские настройки.
bot.use(session({ defaultSession: createDefaultSession }));
bot.use((ctx, next) => {
  trackUserAction(ctx);
  trackUser(ctx.from);
  touchActivity(ctx.from?.id); // экономика: учёт активности для пассивного начисления
  return next();
});

// Файлы из чата запоминаются, чтобы Mini App мог предложить их без повторной загрузки.
bot.use(chatFilesMiddleware());
bot.use(autoDeleteMiddleware);

// Гейт доступности разделов и отдельных функций: если админ отключил их в Admin Panel → Доступность,
// открыть его через главное меню нельзя (кроме самого администратора, для него разделы
// всегда доступны, иначе он рискует сам себя заблокировать).
bot.use((ctx, next) => {
  const data = ctx.callbackQuery?.data;
  const match = typeof data === 'string' && data.match(/^main:([a-z]+)$/);

  if (match) {
    const sectionId = match[1];
    if (!isAdminCtx(ctx) && !isSectionEnabled(sectionId)) {
      return ctx.answerCbQuery('🚫 Раздел временно отключён администратором', { show_alert: true });
    }
  } else if (typeof data === 'string' && !isAdminCtx(ctx)) {
    // Отдельная функция может быть отключена при включённом разделе (и кнопка в старом сообщении ещё жива).
    const tool = disabledToolForAction(data);
    if (tool) return ctx.answerCbQuery(disabledMessage(tool), { show_alert: true });
  }

  return next();
});

// Хук подстановки ранее присланного файла должен стоять ДО обработчиков разделов -
// он оборачивает их вызов (await next()) и смотрит, что они выставили в сессии.
registerPendingInputHooks(bot);

registerStartCommand(bot);
registerHelpCommand(bot);
registerTextCommands(bot); // /cat /fact /excuse /toupper /tolower /howmanywords /caesar /uncaesar
registerMiniAppCommands(bot); // /app
require('./bot/commands/pdfCommands').registerPdfCommands(bot); // /extract 1-3,5
require('./bot/commands/pokerCommand').registerPokerCommand(bot); // /poker
require('./bot/commands/textFileCommands').registerTextFileCommands(bot); // /txt, /tomd с текстом и join (до mediaCommands: перехватывает /tomd с текстом)
require('./bot/commands/mediaCommands').registerMediaCommands(bot); // слэш-команды-алиасы (/tomp3, /ocr...)
registerMainMenuHandlers(bot);
registerSettingsHandlers(bot);
registerDeveloperHandlers(bot);
registerDocumentsHandlers(bot);
registerMediaHandlers(bot);
registerNetworkHandlers(bot);
registerFunHandlers(bot);
registerUtilitiesHandlers(bot);
registerAdminHandlers(bot);
registerTextInputRouter(bot);
registerDocumentInputRouter(bot);

bot.catch((err, ctx) => {
  console.error(`Ошибка при обработке ${ctx.updateType}:`, err);
  logError(err, { ctx, updateType: ctx.updateType, userId: ctx.from?.id });
  ctx.reply('⚠️ Произошла непредвиденная ошибка. Попробуйте еще раз или начните заново командой /start.').catch(() => {});
});


async function configureBotMenu() {
  const commands = [
    { command: 'start', description: 'Перезапустить бота' },
    { command: 'help', description: 'Справка по Toolkit' },
  ];
  if (isMiniAppEnabled()) commands.push({ command: 'app', description: 'Открыть приложение' });
  await bot.telegram.setMyCommands(commands);

  // Кнопка "Меню" рядом с полем ввода: приложение (если настроено WEBAPP_URL с HTTPS), иначе список команд.
  if (isMiniAppEnabled()) {
    await bot.telegram.setChatMenuButton({ menuButton: { type: 'web_app', text: 'Toolkit', web_app: { url: webAppUrl() } } });
  } else {
    await bot.telegram.setChatMenuButton({ menuButton: { type: 'commands' } });
  }
}

/* ------------------------------------------------------------------ запуск и остановка */

let stopping = false;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const RETRY_DELAYS_MS = [2000, 4000, 8000, 15000, 30000]; // дальше - каждые 30 секунд

/** Текст причины для лога. У node-fetch при сетевом сбое message бывает пустым - тогда берём code/type/cause. */
function describeError(err) {
  if (err?.response?.error_code === 409) {
    return '409 Conflict: этот токен уже опрашивает другой экземпляр бота (старый процесс ещё не завершился или бот запущен где-то ещё)';
  }
  const parts = [err?.message, err?.code, err?.type, err?.cause?.code, err?.cause?.message].filter(Boolean);
  return [...new Set(parts)].join(' | ') || String(err);
}

/**
 * Запускает long polling и перезапускает его при сбое. Промис Telegraf bot.launch() резолвится ТОЛЬКО когда бот
 * остановлен, а при ошибке (409 Conflict при перезапуске/деплое, таймаут getMe/deleteWebhook) отклоняется. Раньше отказ
 * никто не обрабатывал: Mini App-сервер жил дальше, а бот молча оставался незапущенным, и при остановке
 * bot.stop() добавлял ошибку "Bot is not running!". Теперь запуск повторяется с нарастающей паузой.
 * Служебные повторы пишутся через console.warn, чтобы не засорять журнал ошибок админ-панели.
 */
async function runBotWithRetry() {
  for (let attempt = 0; !stopping; attempt += 1) {
    try {
      await bot.launch(); // возвращается только после остановки бота
      return;
    } catch (err) {
      if (stopping) return;
      if (err?.response?.error_code === 401) {
        console.error('❌ Telegram отклонил BOT_TOKEN (401 Unauthorized). Проверьте токен в .env - бот не будет запущен.', err);
        return;
      }
      const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
      console.warn(`⚠️ Бот не запустился (попытка ${attempt + 1}): ${describeError(err)}. Повтор через ${delay / 1000} с.`);
      if (attempt === 9) console.error(`Бот не может запуститься уже ${attempt + 1} раз подряд: ${describeError(err)}`);
      // после неудачного запуска Telegraf мог оставить полузапущенное состояние: чистим (stop() без запущенного бота бросает ошибку - это нормально)
      try { bot.stop('retry'); } catch (stopErr) { /* бот и не был запущен */ }
      await sleep(delay);
    }
  }
}

/** Меню и команды бота. Сетевой сбой при старте не должен оставлять бота без меню: несколько повторов. */
async function configureBotMenuWithRetry() {
  const attempts = 6;
  for (let attempt = 0; attempt < attempts && !stopping; attempt += 1) {
    try {
      await configureBotMenu();
      return;
    } catch (err) {
      if (attempt === attempts - 1) {
        console.error('Не удалось настроить меню бота:', err);
        return;
      }
      console.warn(`⚠️ Меню бота: попытка ${attempt + 1} не удалась (${describeError(err)}), повтор...`);
      await sleep(RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]);
    }
  }
}

// Логи ошибок старше 20 дней удаляются автоматически: при старте и затем раз в час
// (плюс при каждом открытии журнала в админ-панели).
purgeOldErrors();
setInterval(purgeOldErrors, 60 * 60 * 1000).unref();

async function main() {
  const botTask = runBotWithRetry();
  // Polling стартует не мгновенно: ошибка запуска (409, сеть) приходит в первые секунды. Если за это время
  // bot.launch() не отказал - считаем, что бот работает.
  const early = await Promise.race([botTask.then(() => 'stopped'), sleep(4000).then(() => 'running')]);
  if (early === 'running') console.log('🚀 Toolkit Bot запущен');

  configureBotMenuWithRetry();
  require('./services/epicFreeWatcher').startEpicFreeWatcher(bot); // уведомления о бесплатных раздачах Epic Games подписчикам

  botTask.then(() => console.log('🛑 Toolkit Bot остановлен'));
}

let webServer = null;
startWebServer(bot).then((server) => { webServer = server; }).catch((err) => {
  console.error('Не удалось запустить Mini App сервер:', err);
});

main().catch((err) => {
  console.error('Ошибка при запуске бота:', err);
});

// Необработанные отказы промисов не должны ронять бота: логируем и продолжаем работу.
process.on('unhandledRejection', (reason) => {
  console.error('Необработанный отказ промиса:', reason);
});

function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  try { stopWebServer(webServer); } catch (err) { console.error('Ошибка остановки Mini App сервера:', err); }
  // bot.stop() бросает "Bot is not running!", если polling ещё не стартовал (например, во время ретраев запуска) - это не ошибка.
  try {
    bot.stop(signal);
  } catch (err) {
    if (!/not running/i.test(err?.message || '')) console.error('Ошибка остановки бота:', err);
  }
  closeDb();
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
