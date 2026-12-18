const {
  setAwaitingInput,
  clearAwaitingInput,
  getAwaitingInput,
} = require('../../../../utils/session');
const {
  isSupportedFile,
  formatSupportedFormats,
  buildBackKeyboard,
  cleanupFiles,
} = require('./mediaUtils');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../../utils/progressMessage');
const { ToolUnavailableError } = require('../../../../utils/systemTools');
const { sendResult } = require('./mediaResultSender');
const { sectionsForMediaType } = require('../../../../utils/fileToolCompat');

/**
 * Создаёт инструмент, который последовательно принимает ДВА файла (например
 * "основное видео" + "фото-ватермарк") и затем объединяет их одной операцией.
 *
 * config: {
 *   key, toolName, category, title,
 *   firstMediaType, firstPrompt,
 *   secondMediaType, secondPrompt,
 *   combine: async (firstFile, secondFile) => { outputPath, outputName },
 *   outputAs, hideCaption
 * }
 */
function createTwoFileMediaTool(config) {
  const actionId = `media:tool:${config.key}`;
  const backCallback = `main:${config.category}`;

  function backKeyboard() {
    return buildBackKeyboard(backCallback);
  }

  async function askFirst(ctx) {
    setAwaitingInput(ctx, config.toolName, 'awaitFirst', {});
    await ctx.editMessageText(
      [
        config.title,
        '',
        config.firstPrompt,
        '',
        `Поддерживаемые форматы: ${formatSupportedFormats(config.firstMediaType)}.`,
        'Максимальный размер файла: 20 МБ.',
      ].join('\n'),
      { parse_mode: 'Markdown', ...backKeyboard() },
    );
  }

  async function askSecond(ctx, firstFile) {
    // Доп. параметры (например, положение водяного знака из Mini App) переходят на второй шаг вместе с первым файлом.
    const { options } = getAwaitingInput(ctx)?.params || {};
    setAwaitingInput(ctx, config.toolName, 'awaitSecond', { firstFile, options });
    await ctx.reply(
      [
        config.title,
        '',
        config.secondPrompt,
        '',
        `Поддерживаемые форматы: ${formatSupportedFormats(config.secondMediaType)}.`,
        `Максимальный размер файла: ${config.secondMaxMb || 20} МБ.`,
      ].join('\n'),
      { parse_mode: 'Markdown', ...backKeyboard() },
    );
  }

  async function finish(ctx, firstFile, secondFile, options = {}) {
    const processingMessage = await sendProcessingMessage(ctx);

    try {
      const result = await config.combine(firstFile, secondFile, options);
      await deleteProcessingMessage(ctx, processingMessage);
      await sendResult(ctx, { category: config.category, outputAs: config.outputAs, hideCaption: config.hideCaption }, result);
    } catch (err) {
      console.error(`${config.key} error:`, err);
      await deleteProcessingMessage(ctx, processingMessage);
      const friendly = err instanceof ToolUnavailableError
        ? '⚠️ FFmpeg не установлен на сервере - обработка временно недоступна.'
        : `⚠️ Не удалось выполнить операцию. ${err.message}`;
      await ctx.reply(friendly, backKeyboard());
    } finally {
      clearAwaitingInput(ctx);
      await cleanupFiles([firstFile, secondFile]);
    }
  }

  function registerActions(bot) {
    bot.action(actionId, async (ctx) => {
      await ctx.answerCbQuery();
      await askFirst(ctx);
    });
  }

  async function handleFileInput(ctx, file) {
    const awaiting = getAwaitingInput(ctx);
    const step = awaiting?.step;

    if (step === 'awaitFirst') {
      if (!isSupportedFile(file, config.firstMediaType)) {
        await ctx.reply(
          `⚠️ Неподдерживаемый формат. Поддерживаются: ${formatSupportedFormats(config.firstMediaType)}.`,
          backKeyboard(),
        );
        await cleanupFiles([file]);
        return;
      }
      await askSecond(ctx, file);
      return;
    }

    if (step === 'awaitSecond') {
      const firstFile = awaiting.params.firstFile;
      if (!isSupportedFile(file, config.secondMediaType)) {
        await ctx.reply(
          `⚠️ Неподдерживаемый формат. Поддерживаются: ${formatSupportedFormats(config.secondMediaType)}.`,
          backKeyboard(),
        );
        await cleanupFiles([file]);
        return;
      }
      if (config.secondMaxMb && (file.fileSize || 0) > config.secondMaxMb * 1024 * 1024) {
        await ctx.reply(`⚠️ Файл больше ${config.secondMaxMb} МБ. Пришлите файл поменьше.`, backKeyboard());
        await cleanupFiles([file]);
        return;
      }
      await finish(ctx, firstFile, file, awaiting.params.options || {});
      return;
    }

    // Неизвестный шаг (например, сессия истекла) — начинаем заново
    await cleanupFiles([file]);
    await askFirst(ctx);
  }

  return {
    TOOL_NAME: config.toolName,
    ACCEPTS_SECTIONS: sectionsForMediaType(config.firstMediaType),
    registerActions,
    handleFileInput,
  };
}

module.exports = { createTwoFileMediaTool };
