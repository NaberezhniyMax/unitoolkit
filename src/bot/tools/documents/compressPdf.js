const fs = require('fs/promises');
const path = require('path');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir, formatBytes } = require('../../../utils/fileUtils');
const { runBinary, ToolUnavailableError } = require('../../../utils/systemTools');

const TOOL_NAME = 'compressPdf';
const TITLE = '🗜 *Compress PDF*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', {});
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте PDF — бот пересожмёт встроенные изображения через Ghostscript, чтобы уменьшить размер файла.\n\nОграничение размера: 20 МБ.`,
    { parse_mode: 'Markdown', ...backOnly('documents:pdf') },
  );
}

async function compressWithGhostscript(inputPath, outputPath) {
  await runBinary('gs', [
    '-sDEVICE=pdfwrite',
    '-dCompatibilityLevel=1.4',
    '-dPDFSETTINGS=/ebook', // разумный баланс качество/размер для большинства документов
    '-dNOPAUSE',
    '-dQUIET',
    '-dBATCH',
    `-sOutputFile=${outputPath}`,
    inputPath,
  ]);
}

async function handleFileInput(ctx, file) {
  const outputPath = path.join(file.workDir, 'compressed.pdf');

  try {
    await compressWithGhostscript(file.localPath, outputPath);
    const [originalStat, compressedStat] = await Promise.all([
      fs.stat(file.localPath),
      fs.stat(outputPath),
    ]);

    const savedPercent = Math.max(
      0,
      Math.round((1 - compressedStat.size / originalStat.size) * 100),
    );

    const resultBytes = await fs.readFile(outputPath);
    await ctx.replyWithDocument(
      { source: resultBytes, filename: 'compressed.pdf' },
      {
        caption: `✅ Готово.\nБыло: ${formatBytes(originalStat.size)}\nСтало: ${formatBytes(compressedStat.size)}\nЭкономия: ${savedPercent}%`,
        ...backOnly('documents:pdf'),
      },
    );
  } catch (err) {
    console.error('compressPdf error:', err);
    if (err instanceof ToolUnavailableError) {
      await ctx.reply('⚠️ Сжатие PDF временно недоступно: на сервере не установлен Ghostscript.', backOnly('documents:pdf'));
    } else {
      await ctx.reply('⚠️ Не удалось сжать документ. Проверьте, что это корректный PDF.', backOnly('documents:pdf'));
    }
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

function registerActions(bot) {
  bot.action('doc:tool:compressPdf', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, handleFileInput };
