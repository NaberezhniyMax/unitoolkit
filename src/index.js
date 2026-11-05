require('dotenv').config();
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
const { createDefaultSession, trackUserAction } = require('./utils/session');
const { trackUser } = require('./utils/userStore');
const { logError } = require('./utils/errorLogStore');
const { isSectionEnabled } = require('./utils/toolAvailability');

const token = process.env.BOT_TOKEN;

if (!token) {
  console.error('❌ BOT_TOKEN не найден. Добавьте его в файл .env (см. .env.example).');
  process.exit(1);
}

const bot = new Telegraf(token);

// Сессия хранит состояние текущего инструмента, профиль и пользовательские настройки.
bot.use(session({ defaultSession: createDefaultSession }));
bot.use((ctx, next) => {
  trackUserAction(ctx);
  trackUser(ctx.from);
  return next();
});
bot.use(autoDeleteMiddleware);

// Гейт доступности разделов: если админ отключил раздел в Admin Panel → Доступность,
// открыть его через главное меню нельзя (кроме самого администратора, для него разделы
// всегда доступны, иначе он рискует сам себя заблокировать).
bot.use((ctx, next) => {
  const data = ctx.callbackQuery?.data;
  const match = typeof data === 'string' && data.match(/^main:([a-z]+)$/);

  if (match) {
    const sectionId = match[1];
    const adminId = process.env.ADMIN_ID;
    const requesterIsAdmin = Boolean(adminId && ctx.from?.id && String(ctx.from.id) === String(adminId));

    if (!requesterIsAdmin && !isSectionEnabled(sectionId)) {
      return ctx.answerCbQuery('🚫 Раздел временно отключён администратором', { show_alert: true });
    }
  }

  return next();
});

// Хук подстановки ранее присланного файла должен стоять ДО обработчиков разделов -
// он оборачивает их вызов (await next()) и смотрит, что они выставили в сессии.
registerPendingInputHooks(bot);

registerStartCommand(bot);
registerHelpCommand(bot);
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
  logError(err, { updateType: ctx.updateType, userId: ctx.from?.id });
  ctx.reply('⚠️ Произошла непредвиденная ошибка. Попробуйте еще раз или начните заново командой /start.').catch(() => {});
});


async function configureBotMenu() {
  await bot.telegram.setMyCommands([
    { command: 'start', description: 'Перезапустить бота' },
    { command: 'help', description: 'Справка по Toolkit' },
  ]);
  // Показывает список команд по кнопке "Меню" рядом с полем ввода сообщения
  await bot.telegram.setChatMenuButton({ type: 'commands' });
}

configureBotMenu().catch((err) => {
  console.error('Не удалось настроить меню бота:', err);
});

// ВАЖНО: promise от bot.launch() резолвится только когда бот ОСТАНОВЛЕН (после bot.stop()),
// а не когда он запустился — это особенность Telegraf. Поэтому лог о старте пишем сразу
// после вызова launch() (он начинает поллинг синхронно), а .then() — для лога об остановке.
const launchPromise = bot.launch();
console.log('🚀 Toolkit Bot запущен');

launchPromise.then(() => {
  console.log('🛑 Toolkit Bot остановлен');
});

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
