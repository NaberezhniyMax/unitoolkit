const fs = require('fs/promises');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');
const { ToolUnavailableError } = require('../../../utils/systemTools');
const { renderPdfToPngPages } = require('../../../utils/pdfRaster');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');

const TOOL_NAME = 'pdfToImage';
const TITLE = '📄 *PDF → Image*';
const MAX_PAGES_TO_RENDER = 20; // защита от флуда сообщениями

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', {});
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте PDF — каждая страница будет прислана отдельным PNG-изображением.\n\nМаксимум ${MAX_PAGES_TO_RENDER} страниц за раз. Ограничение размера: 20 МБ.`,
    { parse_mode: 'Markdown', ...backOnly('documents:convert') },
  );
}

async function handleFileInput(ctx, file) {
  const processingMessage = await sendProcessingMessage(ctx, '⏳ Рендерю страницы в изображения...');
  try {
    const pagePaths = await renderPdfToPngPages(file.localPath, file.workDir);

    if (pagePaths.length === 0) {
      throw new Error('Ghostscript не вернул ни одной страницы');
    }

    if (pagePaths.length > MAX_PAGES_TO_RENDER) {
      await deleteProcessingMessage(ctx, processingMessage);
      await ctx.reply(
        `⚠️ В документе ${pagePaths.length} страниц — это больше лимита в ${MAX_PAGES_TO_RENDER}. Используйте Extract Pages, чтобы уменьшить документ.`,
        backOnly('documents:convert'),
      );
      return;
    }

    const mediaGroup = await Promise.all(
      pagePaths.map(async (pagePath) => ({
        type: 'photo',
        media: { source: await fs.readFile(pagePath) },
      })),
    );

    // Telegram допускает до 10 элементов в одной media group — при необходимости отправляем несколькими группами
    const chunkSize = 10;
    for (let i = 0; i < mediaGroup.length; i += chunkSize) {
      // eslint-disable-next-line no-await-in-loop
      await ctx.replyWithMediaGroup(mediaGroup.slice(i, i + chunkSize));
    }

    await deleteProcessingMessage(ctx, processingMessage);
    await ctx.reply(`✅ Готово: ${pagePaths.length} страниц.`, backOnly('documents:convert'));
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMessage);
    console.error('pdfToImage error:', err);
    if (err instanceof ToolUnavailableError) {
      await ctx.reply('⚠️ Конвертация PDF в изображения временно недоступна: на сервере не установлен Ghostscript.', backOnly('documents:convert'));
    } else {
      await ctx.reply('⚠️ Не удалось отрендерить страницы. Проверьте, что это корректный PDF.', backOnly('documents:convert'));
    }
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

function registerActions(bot) {
  bot.action('doc:tool:pdfToImage', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, handleFileInput };
