const {
  getAwaitingInput,
  clearAwaitingInput,
  setPendingAttachment,
} = require('../../utils/session');
const { isWithinSizeLimit } = require('../../utils/fileUtils');
const { FILE_TOO_LARGE_MESSAGE } = require('../../utils/messages');
const { describeMessageFile } = require('../../utils/incomingFile');
const { suggestSectionForAttachment } = require('./attachmentSuggestionHandler');
const { allFileTools, deliverFileToTool } = require('./fileDelivery');
const { prepareCommandForFile } = require('../commands/mediaCommands');

/**
 * Единая точка входа для файла: только что присланного или того, на который пользователь ответил
 * командой/точкой (см. bot/commands/mediaCommands.js).
 * @param {object} file - результат describeMessageFile
 */
async function handleIncomingFile(ctx, file) {
  const { fileId, fileName: suggestedName, mimeType, fileSize, sectionKey, caption, kind } = file;

  // Если перед файлом была слэш-команда (/tomp3 и т.п.), она один раз выбирает инструмент и
  // выставляет ему ожидание файла - тогда ниже файл уходит прямо в него, а распознавание
  // вложения не срабатывает. Без команды ничего не меняется.
  if (await prepareCommandForFile(ctx, file)) return;

  const awaiting = getAwaitingInput(ctx);
  const awaitingTool = awaiting ? allFileTools[awaiting.tool] : null;
  const toolWantsFile = Boolean(awaitingTool) && typeof awaitingTool.handleFileInput === 'function';

  if (!toolWantsFile) {
    // Ни один файловый инструмент не ждёт файл (в том числе - ждал текст, а пришёл файл):
    // сбрасываем неактуальное ожидание и обрабатываем файл как присланный "просто так".
    // Раньше в случае "ждал текст" файл молча терялся, а ожидание сбрасывалось без ответа.
    if (awaiting) clearAwaitingInput(ctx);

    if (!isWithinSizeLimit(fileSize)) {
      await ctx.reply(FILE_TOO_LARGE_MESSAGE);
      return;
    }

    // Запоминаем файл, чтобы переиспользовать его, когда пользователь выберет операцию
    // (см. pendingInputHook), и показываем раздел, который скорее всего ему нужен.
    setPendingAttachment(ctx, { fileId, fileName: suggestedName, mimeType, fileSize, sectionKey, kind });
    await suggestSectionForAttachment(ctx, sectionKey);
    return;
  }

  if (!isWithinSizeLimit(fileSize)) {
    await ctx.reply(FILE_TOO_LARGE_MESSAGE);
    return;
  }

  await deliverFileToTool(ctx, awaitingTool, {
    fileId,
    fileName: suggestedName,
    mimeType,
    fileSize,
    caption,
  });
}

function registerDocumentInputRouter(bot) {
  bot.on(['document', 'video', 'video_note', 'audio', 'voice', 'photo', 'sticker'], async (ctx) => {
    await handleIncomingFile(ctx, describeMessageFile(ctx.message));
  });
}

module.exports = { registerDocumentInputRouter, handleIncomingFile };
