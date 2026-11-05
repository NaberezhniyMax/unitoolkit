const { allFileTools, deliverFileToTool } = require('./fileDelivery');
const { getAcceptedSections } = require('../../utils/fileToolCompat');
const { isWithinSizeLimit } = require('../../utils/fileUtils');
const {
  getAwaitingInput,
  getPendingAttachment,
  clearPendingAttachment,
  clearPendingTarget,
} = require('../../utils/session');

// Шаги, на которых инструмент ждёт именно файл (а не текст или выбор кнопкой).
const FILE_AWAITING_STEPS = new Set(['awaitFile', 'awaitFiles', 'awaitFirst', 'awaitPhoto']);

/**
 * Если нажатие кнопки только что перевело какой-то инструмент в режим "жду файл", а у
 * пользователя уже есть присланный ранее файл подходящего типа - отдаём файл инструменту
 * сразу, не заставляя присылать его второй раз.
 *
 * Работает для ВСЕХ разделов (Documents, Media, Fun...) без правок самих инструментов:
 * сравниваем состояние ожидания до и после обработчика кнопки - если оно изменилось и
 * инструмент ждёт файл, значит, это только что открытый инструмент. Раньше эта логика
 * была зашита в mediaToolFactory, поэтому в Documents (и в инструментах с пресетами,
 * мульти-файлами и т.д.) ранее присланный файл просто не подхватывался.
 */
async function reuseAttachmentIfPossible(ctx, awaitingBefore) {
  const awaiting = getAwaitingInput(ctx);
  if (!awaiting || awaiting === awaitingBefore) return;
  if (!FILE_AWAITING_STEPS.has(awaiting.step)) return;

  const pending = getPendingAttachment(ctx);
  if (!pending) return;

  const tool = allFileTools[awaiting.tool];
  if (!tool || typeof tool.handleFileInput !== 'function') return;

  const accepted = getAcceptedSections(tool);
  if (!accepted || !accepted.includes(pending.sectionKey)) return;

  if (!isWithinSizeLimit(pending.fileSize)) {
    clearPendingAttachment(ctx);
    return;
  }

  // Файл расходуется при первом использовании: следующий инструмент снова попросит файл,
  // а не применит старый к новой задаче неожиданно для пользователя.
  clearPendingAttachment(ctx);
  await ctx.reply(`📎 Использую ранее присланный файл: ${pending.fileName}`);
  await deliverFileToTool(ctx, tool, pending);
}

/**
 * Регистрировать ДО обработчиков разделов: middleware должен "обернуть" обработчики кнопок
 * (await next()), чтобы увидеть, какое состояние ожидания они выставили.
 */
function registerPendingInputHooks(bot) {
  bot.use(async (ctx, next) => {
    // Возврат в главное меню и /start - явный сигнал "начинаю заново": забываем присланное.
    const isHome = ctx.callbackQuery?.data === 'main:home';
    const isStart = typeof ctx.message?.text === 'string' && ctx.message.text.startsWith('/start');
    if (isHome || isStart) {
      clearPendingAttachment(ctx);
      clearPendingTarget(ctx);
    }

    if (!ctx.callbackQuery) {
      await next();
      return;
    }

    const awaitingBefore = getAwaitingInput(ctx);
    await next();
    await reuseAttachmentIfPossible(ctx, awaitingBefore);
  });
}

module.exports = { registerPendingInputHooks, reuseAttachmentIfPossible };
