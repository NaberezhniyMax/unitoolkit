const path = require('path');
const documentsTools = require('../tools/documents');
const mediaTools = require('../tools/media');
const networkTools = require('../tools/network');
const funTools = require('../tools/fun');
const { incrementProcessedFiles, clearAwaitingInput, getAwaitingInput } = require('../../utils/session');
const { countOperation } = require('../../utils/operations');
const { downloadTelegramFile, createWorkDir, cleanupWorkDir } = require('../../utils/fileUtils');
const { GENERIC_FILE_ERROR_MESSAGE } = require('../../utils/messages');

// Все инструменты, которые умеют принимать файл (по уникальному TOOL_NAME).
const allFileTools = { ...documentsTools, ...mediaTools, ...networkTools, ...funTools };

/**
 * Скачивает файл из Telegram и передаёт его инструменту. Общая точка для двух сценариев:
 * пользователь прислал файл прямо сейчас (documentInputRouter) и бот подставляет файл,
 * присланный ранее (pendingInputHook) - поэтому обработка у них гарантированно одинаковая.
 * @param {import('telegraf').Context} ctx
 * @param {object} tool - модуль инструмента с handleFileInput
 * @param {{ fileId: string, fileName?: string, mimeType?: string, fileSize?: number, caption?: string }} fileInfo
 */
async function deliverFileToTool(ctx, tool, fileInfo) {
  const { fileId, fileName, mimeType, fileSize, caption } = fileInfo;

  let workDir;
  let localPath;
  // basename - имя файла приходит от пользователя и не должно уметь "выйти" из рабочей папки (../)
  const safeName = path.basename(fileName || `file-${Date.now()}`);

  try {
    workDir = await createWorkDir();
    localPath = path.join(workDir, safeName);
    await downloadTelegramFile(ctx, fileId, localPath);
  } catch (err) {
    console.error('Не удалось скачать входящий файл:', err);
    if (workDir) await cleanupWorkDir(workDir);
    clearAwaitingInput(ctx);
    await ctx.reply(GENERIC_FILE_ERROR_MESSAGE);
    return;
  }

  try {
    await tool.handleFileInput(ctx, {
      localPath,
      workDir,
      fileName: safeName,
      mimeType,
      fileSize,
      // Подпись к файлу (caption) — используется, например, Resize для выбора
      // разрешения без промежуточного шага с кнопками.
      caption,
    });
    incrementProcessedFiles(ctx);

    // Инструмент завершил работу, если он сбросил ожидание файла: добавление файла в набор
    // (Merge, Image → PDF), отказ из-за формата и ошибка обработки - не считаются операцией.
    if (!getAwaitingInput(ctx)) countOperation(ctx);
  } catch (err) {
    console.error('Ошибка обработки входящего файла:', err);
    clearAwaitingInput(ctx);
    await ctx.reply(GENERIC_FILE_ERROR_MESSAGE);
  }
}

module.exports = { allFileTools, deliverFileToTool };
