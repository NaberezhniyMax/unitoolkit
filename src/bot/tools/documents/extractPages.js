const fs = require('fs/promises');
const { PDFDocument } = require('pdf-lib');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');
const { convertWithFallback } = require('../../../services/convert');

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

/** [0,1,2,4,7,8] -> "1-3,5,8-9": компактная запись для API. */
function indicesToRanges(indices) {
  const parts = [];
  let start = null;
  let prev = null;
  [...indices, Infinity].forEach((i) => {
    if (start === null) { start = i; prev = i; return; }
    if (i === prev + 1) { prev = i; return; }
    parts.push(start === prev ? String(start + 1) : `${start + 1}-${prev + 1}`);
    start = i;
    prev = i;
  });
  return parts.join(',');
}

async function extractLocally(inputPath, indices, outPath) {
  const sourcePdf = await PDFDocument.load(await fs.readFile(inputPath));
  const resultPdf = await PDFDocument.create();
  const copiedPages = await resultPdf.copyPages(sourcePdf, indices);
  copiedPages.forEach((page) => resultPdf.addPage(page));
  await fs.writeFile(outPath, await resultPdf.save());
  return outPath;
}

/**
 * Извлекает страницы через API (iLovePDF split + merge_after); если облако недоступно или вернуло файл
 * с неверным числом страниц - собирает PDF на сервере через pdf-lib.
 * @returns {Promise<{ path: string, via: string }>}
 */
async function extractPdfPages(file, indices) {
  return convertWithFallback('extractPages', {
    inputPath: file.localPath,
    fileName: file.fileName,
    outDir: file.workDir,
    ranges: indicesToRanges(indices),
    local: () => extractLocally(file.localPath, indices, `${file.workDir}/extracted-local.pdf`),
    // не доверяем облаку вслепую: в результате должно быть ровно столько страниц, сколько просили
    accept: async (outPath) => (await PDFDocument.load(await fs.readFile(outPath))).getPageCount() === indices.length,
  });
}

async function extractAndSend(ctx, file, rangeText, pageCount) {
  const indices = parsePageRanges(rangeText, pageCount);

  if (indices.length === 0) {
    await ctx.reply('⚠️ Не удалось распознать номера страниц. Проверьте формат, например: `1-3,5,8`', {
      parse_mode: 'Markdown',
      ...backOnly('documents:pdf'),
    });
    return false;
  }

  const { path: outPath } = await extractPdfPages(file, indices);
  await ctx.replyWithDocument(
    { source: await fs.readFile(outPath), filename: `${(file.fileName || 'document').replace(/\.pdf$/i, '')}-pages.pdf` },
    { caption: `✅ Извлечено страниц: ${indices.length}`, ...backOnly('documents:pdf') },
  );
  return true;
}

function registerActions(bot) {
  bot.action('doc:tool:extractPages', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleFileInput(ctx, file) {
  const presetRanges = getAwaitingInput(ctx)?.params?.ranges;
  try {
    const pdfDoc = await PDFDocument.load(await fs.readFile(file.localPath));
    const pageCount = pdfDoc.getPageCount();

    // Команда /extract 1-3,5 уже сообщила страницы - сразу извлекаем, ничего не спрашивая.
    if (presetRanges) {
      const done = await extractAndSend(ctx, file, presetRanges, pageCount);
      if (!done) await ctx.reply(`В документе ${pageCount} стр. Укажите страницы из этого диапазона.`);
      clearAwaitingInput(ctx);
      await cleanupWorkDir(file.workDir);
      return;
    }
    await askForRange(ctx, file, pageCount);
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
    const done = await extractAndSend(ctx, file, text, pageCount);
    if (!done) return; // неверный формат: файл остаётся, ждём новый ввод
  } catch (err) {
    console.error('extractPages error:', err);
    await ctx.reply('⚠️ Не удалось извлечь страницы.', backOnly('documents:pdf'));
  }
  clearAwaitingInput(ctx);
  await cleanupWorkDir(file.workDir);
}

module.exports = { TOOL_NAME, registerActions, handleFileInput, handleTextInput, parsePageRanges, indicesToRanges, extractPdfPages };
