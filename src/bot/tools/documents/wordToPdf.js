const fs = require('fs/promises');
const path = require('path');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');
const { runBinary, ToolUnavailableError } = require('../../../utils/systemTools');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { convertWithFallback } = require('../../../services/convert');

const TOOL_NAME = 'wordToPdf';
const TITLE = '📝 *Word → PDF*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', {});
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте файл .docx - бот сконвертирует его в PDF.\n\nОграничение размера: 20 МБ.`,
    { parse_mode: 'Markdown', ...backOnly('documents:convert') },
  );
}

async function convertWithLibreOffice(inputPath, outDir, targetFormat) {
  await runBinary('soffice', [
    '--headless',
    '--convert-to', targetFormat,
    '--outdir', outDir,
    inputPath,
  ]);

  const baseName = path.basename(inputPath, path.extname(inputPath));
  const outputPath = path.join(outDir, `${baseName}.${targetFormat}`);

  await fs.access(outputPath); // бросит ошибку, если LibreOffice не создал файл
  return outputPath;
}

async function handleFileInput(ctx, file) {
  const processingMessage = await sendProcessingMessage(ctx, '⏳ Конвертирую документ...');
  try {
    // Облачные провайдеры по очереди (CloudConvert, iLovePDF), при их недоступности - LibreOffice на сервере.
    const { path: outputPath } = await convertWithFallback('wordToPdf', {
      inputPath: file.localPath,
      fileName: file.fileName,
      outDir: file.workDir,
      local: () => convertWithLibreOffice(file.localPath, file.workDir, 'pdf'),
    });
    const resultBytes = await fs.readFile(outputPath);
    await deleteProcessingMessage(ctx, processingMessage);

    await ctx.replyWithDocument(
      { source: resultBytes, filename: `${path.basename(file.fileName, path.extname(file.fileName))}.pdf` },
      { caption: '✅ Документ сконвертирован в PDF.', ...backOnly('documents:convert') },
    );
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMessage);
    console.error('wordToPdf error:', err);
    if (err instanceof ToolUnavailableError) {
      await ctx.reply('⚠️ Конвертация Word → PDF временно недоступна: на сервере сломался LibreOffice.', backOnly('documents:convert'));
    } else {
      await ctx.reply('⚠️ Не удалось сконвертировать документ. Проверьте, что это корректный .docx файл.', backOnly('documents:convert'));
    }
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

function registerActions(bot) {
  bot.action('doc:tool:wordToPdf', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, handleFileInput };
