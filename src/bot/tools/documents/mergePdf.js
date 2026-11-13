const { Markup } = require('telegraf');
const fs = require('fs/promises');
const { PDFDocument } = require('pdf-lib');
const { countOperation } = require('../../../utils/operations');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');

const TOOL_NAME = 'mergePdf';
const TITLE = '📄 *Merge PDF*';

function progressKeyboard(count) {
  const rows = [];
  if (count >= 2) {
    rows.push([Markup.button.callback('✅ Объединить', 'doc:merge:done')]);
  }
  rows.push([Markup.button.callback('❌ Отмена', 'doc:merge:cancel')]);
  return Markup.inlineKeyboard(rows);
}

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFiles', { files: [] });
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте PDF-файлы по очереди (минимум 2). Когда закончите - нажмите «Объединить».\n\nОграничение размера: 20 МБ на файл.`,
    { parse_mode: 'Markdown', ...backOnly('documents:pdf') },
  );
}

async function cleanupAccumulated(files) {
  const uniqueDirs = [...new Set(files.map((f) => f.workDir))];
  await Promise.all(uniqueDirs.map((dir) => cleanupWorkDir(dir)));
}

async function mergeFiles(ctx, files) {
  const mergedPdf = await PDFDocument.create();

  for (const file of files) {
    const bytes = await fs.readFile(file.localPath);
    const donorPdf = await PDFDocument.load(bytes);
    const copiedPages = await mergedPdf.copyPages(donorPdf, donorPdf.getPageIndices());
    copiedPages.forEach((page) => mergedPdf.addPage(page));
  }

  return mergedPdf.save();
}

function registerActions(bot) {
  bot.action('doc:tool:mergePdf', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });

  bot.action('doc:merge:done', async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    const files = awaiting?.params?.files || [];

    if (files.length < 2) {
      await ctx.reply('⚠️ Нужно как минимум 2 файла для объединения.', progressKeyboard(files.length));
      return;
    }

    try {
      const mergedBytes = await mergeFiles(ctx, files);
      await ctx.replyWithDocument(
        { source: Buffer.from(mergedBytes), filename: 'merged.pdf' },
        { caption: '✅ PDF-файлы успешно объединены.', ...backOnly('documents:pdf') },
      );
      countOperation(ctx);
    } catch (err) {
      console.error('mergePdf error:', err);
      await ctx.reply('⚠️ Не удалось объединить файлы. Проверьте, что все они являются корректными PDF.', backOnly('documents:pdf'));
    } finally {
      clearAwaitingInput(ctx);
      await cleanupAccumulated(files);
    }
  });

  bot.action('doc:merge:cancel', async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    const files = awaiting?.params?.files || [];
    clearAwaitingInput(ctx);
    await cleanupAccumulated(files);
    await ctx.reply('Операция отменена.', backOnly('documents:pdf'));
  });
}

async function handleFileInput(ctx, file) {
  const awaiting = getAwaitingInput(ctx);
  const files = [...(awaiting?.params?.files || []), file];
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFiles', { files });

  await ctx.reply(`${TITLE}\n\n📎 Добавлен файл ${files.length}: ${file.fileName}`, {
    parse_mode: 'Markdown',
    ...progressKeyboard(files.length),
  });
}

module.exports = { TOOL_NAME, registerActions, handleFileInput };
