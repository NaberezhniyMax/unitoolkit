const path = require('path');
const { sectionsForMediaType } = require('../../../../utils/fileToolCompat');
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
  safeOutputName,
} = require('./mediaUtils');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../../utils/progressMessage');
const { runFfmpeg } = require('./mediaProcessor');
const { ToolUnavailableError } = require('../../../../utils/systemTools');

/**
 * Создаёт инструмент, который делит файл на 2 части по указанной пользователем секунде:
 * сначала спрашивает число (секунду разделения), затем файл, затем присылает обе части.
 *
 * config: {
 *   key, toolName, category, mediaType, title, promptText,
 *   outputExtension, outputAs,
 *   buildBeforeArgs: (input, output, second) => argsArray,
 *   buildAfterArgs: (input, output, second) => argsArray,
 * }
 */
function createSplitAtSecondTool(config) {
  const actionId = `media:tool:${config.key}`;
  const backCallback = `main:${config.category}`;

  function backKeyboard() {
    return buildBackKeyboard(backCallback);
  }

  async function askForSecond(ctx) {
    setAwaitingInput(ctx, config.toolName, 'awaitSecond', {});
    await ctx.editMessageText(
      [config.title, '', config.promptText].join('\n'),
      { parse_mode: 'Markdown', ...backKeyboard() },
    );
  }

  async function askForFile(ctx, second) {
    setAwaitingInput(ctx, config.toolName, 'awaitFile', { second });
    await ctx.reply(
      [
        config.title,
        '',
        `✏️ Теперь пришлите файл - разделю его на 2 части по ${second} сек.`,
        '',
        `Поддерживаемые форматы: ${formatSupportedFormats(config.mediaType)}.`,
        'Максимальный размер файла: 20 МБ.',
      ].join('\n'),
      { parse_mode: 'Markdown', ...backKeyboard() },
    );
  }

  async function handleTextInput(ctx, text) {
    const value = Number(String(text).trim().replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0) {
      await ctx.reply('⚠️ Пришлите положительное число секунд.', backKeyboard());
      return;
    }
    await askForFile(ctx, value);
  }

  async function handleFileInput(ctx, file) {
    const awaiting = getAwaitingInput(ctx);
    const second = awaiting?.params?.second;

    if (!isSupportedFile(file, config.mediaType)) {
      await ctx.reply(
        `⚠️ Неподдерживаемый формат. Поддерживаются: ${formatSupportedFormats(config.mediaType)}.`,
        backKeyboard(),
      );
      await cleanupFiles([file]);
      return;
    }

    const processingMessage = await sendProcessingMessage(ctx);

    try {
      const partOneName = safeOutputName(file.fileName, `-part1${config.outputExtension}`);
      const partTwoName = safeOutputName(file.fileName, `-part2${config.outputExtension}`);
      const partOnePath = path.join(file.workDir, partOneName);
      const partTwoPath = path.join(file.workDir, partTwoName);

      await runFfmpeg(config.buildBeforeArgs(file.localPath, partOnePath, second));
      await runFfmpeg(config.buildAfterArgs(file.localPath, partTwoPath, second));

      await deleteProcessingMessage(ctx, processingMessage);

      const sendPart = config.outputAs === 'video'
        ? (payload, extra) => ctx.replyWithVideo(payload, extra)
        : (payload, extra) => ctx.replyWithAudio(payload, extra);

      await sendPart({ source: partOnePath, filename: partOneName }, { caption: `Часть 1 (0–${second} сек)` });
      await sendPart({ source: partTwoPath, filename: partTwoName }, { caption: `Часть 2 (${second} сек — конец)` });
      await ctx.reply(
        '✅ Файл разделён на 2 части.\n\nНажмите ⬅ Назад для возврата к списку операций.',
        backKeyboard(),
      );
    } catch (err) {
      console.error(`${config.key} error:`, err);
      await deleteProcessingMessage(ctx, processingMessage);
      const friendly = err instanceof ToolUnavailableError
        ? '⚠️ FFmpeg не установлен на сервере — обработка временно недоступна.'
        : `⚠️ Не удалось выполнить операцию. ${err.message}`;
      await ctx.reply(friendly, backKeyboard());
    } finally {
      clearAwaitingInput(ctx);
      await cleanupFiles([file]);
    }
  }

  function registerActions(bot) {
    bot.action(actionId, async (ctx) => {
      await ctx.answerCbQuery();
      await askForSecond(ctx);
    });
  }

  return {
    TOOL_NAME: config.toolName,
    ACCEPTS_SECTIONS: sectionsForMediaType(config.mediaType),
    registerActions,
    handleFileInput,
    handleTextInput,
  };
}

module.exports = { createSplitAtSecondTool };
