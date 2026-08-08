const fs = require('fs/promises');
const { PDFDocument } = require('pdf-lib');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');

const TOOL_NAME = 'extractPages';
const TITLE = '📑 *Extract Pages*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', {});
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте PDF, из которого нужно извлечь страницы.\n\nОграничение размера: 20 МБ.`,
    { parse_mode: 'Markdown', ...backOnly('documents:pdf') },
  );
}

/**
 * Разбирает строку вида "1-3,5,8-9" в массив 0-based индексов страниц.
 * @param {string} rangeText
 * @param {number} pageCount
 * @returns {number[]}
 */
function parsePageRanges(rangeText, pageCount) {
  const indices = new Set();

  rangeText.split(',').map((part) => part.trim()).filter(Boolean).forEach((part) => {
    const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      for (let page = start; page <= end; page += 1) {
        if (page >= 1 && page <= pageCount) indices.add(page - 1);
      }
      return;
    }

    const singlePage = Number(part);
    if (Number.isInteger(singlePage) && singlePage >= 1 && singlePage <= pageCount) {
      indices.add(singlePage - 1);
    }
  });

  return [...indices].sort((a, b) => a - b);
}

async function askForRange(ctx, file, pageCount) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitRange', { file, pageCount });
  await ctx.reply(
    `${TITLE}\n\nВ документе ${pageCount} стр.\n\n✏️ Отправьте номера страниц, например: \`1-3,5,8\``,
    { parse_mode: 'Markdown', ...backOnly('documents:pdf') },
  );
}

async function extractAndSend(ctx, file, rangeText, pageCount) {
  const indices = parsePageRanges(rangeText, pageCount);

  if (indices.length === 0) {
    await ctx.reply('⚠️ Не удалось распознать номера страниц. Проверьте формат, например: `1-3,5,8`', {
      parse_mode: 'Markdown',
      ...backOnly('documents:pdf'),
    });
    return;
  }

  const bytes = await fs.readFile(file.localPath);
  const sourcePdf = await PDFDocument.load(bytes);
  const resultPdf = await PDFDocument.create();
  const copiedPages = await resultPdf.copyPages(sourcePdf, indices);
  copiedPages.forEach((page) => resultPdf.addPage(page));
  const resultBytes = await resultPdf.save();

  await ctx.replyWithDocument(
    { source: Buffer.from(resultBytes), filename: 'extracted.pdf' },
    { caption: `✅ Извлечено страниц: ${indices.length}`, ...backOnly('documents:pdf') },
  );
}

function registerActions(bot) {
  bot.action('doc:tool:extractPages', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleFileInput(ctx, file) {
  try {
    const bytes = await fs.readFile(file.localPath);
    const pdfDoc = await PDFDocument.load(bytes);
    await askForRange(ctx, file, pdfDoc.getPageCount());
  } catch (err) {
    console.error('extractPages error:', err);
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
    await ctx.reply('⚠️ Не удалось открыть документ. Проверьте, что это корректный PDF.', backOnly('documents:pdf'));
  }
}

async function handleTextInput(ctx, text) {
  const { params } = getAwaitingInput(ctx);
  const { file, pageCount } = params;

  try {
    await extractAndSend(ctx, file, text, pageCount);
  } catch (err) {
    console.error('extractPages error:', err);
    await ctx.reply('⚠️ Не удалось извлечь страницы.', backOnly('documents:pdf'));
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

module.exports = { TOOL_NAME, registerActions, handleFileInput, handleTextInput };
