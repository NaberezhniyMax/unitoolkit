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
const { registerTextInputRouter } = require('./bot/handlers/textInputRouter');
const { registerDocumentInputRouter } = require('./bot/handlers/documentInputRouter');
const { autoDeleteMiddleware } = require('./bot/middlewares/autoDeleteMiddleware');
const { createDefaultSession, trackUserAction } = require('./utils/session');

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
  return next();
});
bot.use(autoDeleteMiddleware);

registerStartCommand(bot);
registerHelpCommand(bot);
registerMainMenuHandlers(bot);
registerSettingsHandlers(bot);
registerDeveloperHandlers(bot);
registerDocumentsHandlers(bot);
registerMediaHandlers(bot);
registerNetworkHandlers(bot);
registerTextInputRouter(bot);
registerDocumentInputRouter(bot);

bot.catch((err, ctx) => {
  console.error(`Ошибка при обработке ${ctx.updateType}:`, err);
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
