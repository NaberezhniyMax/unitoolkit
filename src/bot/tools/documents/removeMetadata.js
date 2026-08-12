const fs = require('fs/promises');
const { PDFDocument } = require('pdf-lib');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');

const TOOL_NAME = 'removeMetadata';
const TITLE = '🧹 *Remove Metadata*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', {});
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте PDF - бот очистит поля метаданных (автор, заголовок, программа-создатель и т.д.).\n\nОграничение размера: 20 МБ.`,
    { parse_mode: 'Markdown', ...backOnly('documents:pdf') },
  );
}

async function handleFileInput(ctx, file) {
  try {
    const bytes = await fs.readFile(file.localPath);
    const pdfDoc = await PDFDocument.load(bytes);

    pdfDoc.setTitle('');
    pdfDoc.setAuthor('');
    pdfDoc.setSubject('');
    pdfDoc.setKeywords([]);
    pdfDoc.setProducer('');
    pdfDoc.setCreator('');
    // Примечание: pdf-lib требует валидную дату для полей CreationDate/ModificationDate,
    // полностью удалить их нельзя — только перезаписать текущим моментом при сохранении.

    const resultBytes = await pdfDoc.save();

    await ctx.replyWithDocument(
      { source: Buffer.from(resultBytes), filename: 'no-metadata.pdf' },
      { caption: '✅ Метаданные очищены.', ...backOnly('documents:pdf') },
    );
  } catch (err) {
    console.error('removeMetadata error:', err);
    await ctx.reply('⚠️ Не удалось обработать документ. Проверьте, что это корректный PDF.', backOnly('documents:pdf'));
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

function registerActions(bot) {
  bot.action('doc:tool:removeMetadata', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, handleFileInput };
