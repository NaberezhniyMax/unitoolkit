const { Markup } = require('telegraf');
const fs = require('fs/promises');
const { PDFDocument } = require('pdf-lib');
const { countOperation } = require('../../../utils/operations');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');

const TOOL_NAME = 'imageToPdf';
const TITLE = '🖼 *Image → PDF*';

function progressKeyboard(count) {
  const rows = [];
  if (count >= 1) {
    rows.push([Markup.button.callback('✅ Собрать PDF', 'doc:imageToPdf:done')]);
  }
  rows.push([Markup.button.callback('❌ Отмена', 'doc:imageToPdf:cancel')]);
  return Markup.inlineKeyboard(rows);
}

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFiles', { files: [] });
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте одно или несколько изображений (JPG/PNG). Каждое станет отдельной страницей PDF. Когда закончите - нажмите «Собрать PDF».`,
    { parse_mode: 'Markdown', ...backOnly('documents:convert') },
  );
}

async function cleanupAccumulated(files) {
  const uniqueDirs = [...new Set(files.map((f) => f.workDir))];
  await Promise.all(uniqueDirs.map((dir) => cleanupWorkDir(dir)));
}

async function embedImage(pdfDoc, bytes, mimeType, fileName) {
  const isPng = mimeType === 'image/png' || fileName.toLowerCase().endsWith('.png');
  return isPng ? pdfDoc.embedPng(bytes) : pdfDoc.embedJpg(bytes);
}

async function buildPdf(files) {
  const pdfDoc = await PDFDocument.create();

  for (const file of files) {
    const bytes = await fs.readFile(file.localPath);
    // eslint-disable-next-line no-await-in-loop
    const image = await embedImage(pdfDoc, bytes, file.mimeType, file.fileName);
    const page = pdfDoc.addPage([image.width, image.height]);
    page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
  }

  return pdfDoc.save();
}

function registerActions(bot) {
  bot.action('doc:tool:imageToPdf', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });

  bot.action('doc:imageToPdf:done', async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    const files = awaiting?.params?.files || [];

    if (files.length === 0) {
      await ctx.reply('⚠️ Сначала отправьте хотя бы одно изображение.', progressKeyboard(0));
      return;
    }

    try {
      const pdfBytes = await buildPdf(files);
      await ctx.replyWithDocument(
        { source: Buffer.from(pdfBytes), filename: 'images.pdf' },
        { caption: `✅ Собран PDF из ${files.length} изображений.`, ...backOnly('documents:convert') },
      );
      countOperation(ctx);
    } catch (err) {
      console.error('imageToPdf error:', err);
      await ctx.reply('⚠️ Не удалось собрать PDF. Проверьте, что все файлы - корректные изображения JPG/PNG.', backOnly('documents:convert'));
    } finally {
      clearAwaitingInput(ctx);
      await cleanupAccumulated(files);
    }
  });

  bot.action('doc:imageToPdf:cancel', async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    const files = awaiting?.params?.files || [];
    clearAwaitingInput(ctx);
    await cleanupAccumulated(files);
    await ctx.reply('Операция отменена.', backOnly('documents:convert'));
  });
}

async function handleFileInput(ctx, file) {
  const awaiting = getAwaitingInput(ctx);
  const files = [...(awaiting?.params?.files || []), file];
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFiles', { files });

  await ctx.reply(`${TITLE}\n\n📎 Добавлено изображение ${files.length}: ${file.fileName}`, {
    parse_mode: 'Markdown',
    ...progressKeyboard(files.length),
  });
}

module.exports = { TOOL_NAME, registerActions, handleFileInput };
