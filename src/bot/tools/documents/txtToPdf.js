const fs = require('fs/promises');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');

const TOOL_NAME = 'txtToPdf';
const TITLE = '📋 *TXT → PDF*';

const PAGE_WIDTH = 595; // A4 в pt
const PAGE_HEIGHT = 842;
const MARGIN = 50;
const FONT_SIZE = 12;
const LINE_HEIGHT = 16;

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', {});
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте файл .txt - бот оформит его в PDF-документ.\n\nОграничение размера: 20 МБ.`,
    { parse_mode: 'Markdown', ...backOnly('documents:convert') },
  );
}

function wrapLine(text, font, fontSize, maxWidth) {
  const words = text.split(' ');
  const lines = [];
  let currentLine = '';

  words.forEach((word) => {
    const candidate = currentLine ? `${currentLine} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) > maxWidth && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = candidate;
    }
  });

  if (currentLine) lines.push(currentLine);
  return lines.length > 0 ? lines : [''];
}

async function buildPdfFromText(text) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const maxWidth = PAGE_WIDTH - MARGIN * 2;

  const rawLines = text.split(/\r?\n/);
  const wrappedLines = rawLines.flatMap((line) => wrapLine(line, font, FONT_SIZE, maxWidth));

  let page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN;

  wrappedLines.forEach((line) => {
    if (y < MARGIN) {
      page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      y = PAGE_HEIGHT - MARGIN;
    }
    page.drawText(line, { x: MARGIN, y, size: FONT_SIZE, font, color: rgb(0, 0, 0) });
    y -= LINE_HEIGHT;
  });

  return pdfDoc.save();
}

async function handleFileInput(ctx, file) {
  try {
    const text = await fs.readFile(file.localPath, 'utf8');
    const pdfBytes = await buildPdfFromText(text);

    await ctx.replyWithDocument(
      { source: Buffer.from(pdfBytes), filename: 'document.pdf' },
      { caption: '✅ Текстовый файл сконвертирован в PDF.', ...backOnly('documents:convert') },
    );
  } catch (err) {
    console.error('txtToPdf error:', err);
    await ctx.reply('⚠️ Не удалось прочитать файл. Убедитесь, что это текстовый .txt файл в кодировке UTF-8.', backOnly('documents:convert'));
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

function registerActions(bot) {
  bot.action('doc:tool:txtToPdf', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, handleFileInput };
