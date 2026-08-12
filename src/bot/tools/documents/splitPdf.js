const fs = require('fs/promises');
const { PDFDocument } = require('pdf-lib');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');

const TOOL_NAME = 'splitPdf';
const TITLE = '✂️ *Split PDF*';
const MAX_PAGES_TO_SPLIT = 50; // защита от флуда — при большем числе страниц лучше использовать Extract Pages

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', {});
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте PDF - бот разобьёт его на отдельные файлы, по одной странице в каждом.\n\nМаксимум ${MAX_PAGES_TO_SPLIT} страниц за раз. Ограничение размера: 20 МБ.`,
    { parse_mode: 'Markdown', ...backOnly('documents:pdf') },
  );
}

async function handleFileInput(ctx, file) {
  try {
    const bytes = await fs.readFile(file.localPath);
    const sourcePdf = await PDFDocument.load(bytes);
    const pageCount = sourcePdf.getPageCount();

    if (pageCount > MAX_PAGES_TO_SPLIT) {
      await ctx.reply(
        `⚠️ В документе ${pageCount} страниц - это больше лимита в ${MAX_PAGES_TO_SPLIT}. Используйте «Extract Pages», чтобы выбрать нужный диапазон.`,
        backOnly('documents:pdf'),
      );
      return;
    }

    const processingMessage = await sendProcessingMessage(ctx, `⏳ Разбиваю документ на ${pageCount} файлов...`);

    for (let i = 0; i < pageCount; i += 1) {
      const singlePagePdf = await PDFDocument.create();
      const [copiedPage] = await singlePagePdf.copyPages(sourcePdf, [i]);
      singlePagePdf.addPage(copiedPage);
      const pageBytes = await singlePagePdf.save();
      // eslint-disable-next-line no-await-in-loop
      await ctx.replyWithDocument({ source: Buffer.from(pageBytes), filename: `page-${i + 1}.pdf` });
    }

    await deleteProcessingMessage(ctx, processingMessage);
    await ctx.reply('✅ Документ успешно разбит на страницы.', backOnly('documents:pdf'));
  } catch (err) {
    console.error('splitPdf error:', err);
    await ctx.reply('⚠️ Не удалось разбить документ. Проверьте, что это корректный PDF.', backOnly('documents:pdf'));
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

function registerActions(bot) {
  bot.action('doc:tool:splitPdf', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, handleFileInput };
