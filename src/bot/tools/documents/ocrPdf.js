const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');
const { ToolUnavailableError } = require('../../../utils/systemTools');
const { renderPdfToPngPages } = require('../../../utils/pdfRaster');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { createWorker } = require('tesseract.js');

const TOOL_NAME = 'ocrPdf';
const TITLE = '📄 *PDF → Text*';
const OCR_LANGUAGE = 'rus+eng'; // язык распознавания фиксирован — выбор языка убран
const MAX_PAGES_FOR_OCR = 15; // OCR постранично — операция тяжёлая, ограничиваем нагрузку
const MAX_TEXT_LENGTH = 3500;

function escapeMarkdown(value) {
  return String(value).replace(/([_*`[\]])/g, '\\$1');
}

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', {});
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте PDF (в том числе скан) — бот распознает текст на каждой странице (русский + английский).\n\nМаксимум ${MAX_PAGES_FOR_OCR} страниц. Ограничение размера: 20 МБ.`,
    { parse_mode: 'Markdown', ...backOnly('documents:pdf') },
  );
}

async function recognizePages(pagePaths) {
  const worker = await createWorker(OCR_LANGUAGE);
  try {
    const texts = [];
    for (const pagePath of pagePaths) {
      // eslint-disable-next-line no-await-in-loop
      const { data } = await worker.recognize(pagePath);
      texts.push(data.text.trim());
    }
    return texts;
  } finally {
    await worker.terminate();
  }
}

async function handleFileInput(ctx, file) {
  const processingMessage = await sendProcessingMessage(ctx, '⏳ Рендерю страницы и распознаю текст, это может занять некоторое время...');
  try {
    const pagePaths = await renderPdfToPngPages(file.localPath, file.workDir);

    if (pagePaths.length > MAX_PAGES_FOR_OCR) {
      await deleteProcessingMessage(ctx, processingMessage);
      await ctx.reply(
        `⚠️ В документе ${pagePaths.length} страниц — это больше лимита в ${MAX_PAGES_FOR_OCR}. Используйте Extract Pages, чтобы уменьшить документ.`,
        backOnly('documents:pdf'),
      );
      return;
    }

    const pageTexts = await recognizePages(pagePaths);
    const fullText = pageTexts
      .map((text, index) => `— Страница ${index + 1} —\n${text || '(текст не найден)'}`)
      .join('\n\n');

    await deleteProcessingMessage(ctx, processingMessage);

    if (!fullText.trim()) {
      await ctx.reply('⚠️ Текст в документе не найден.', backOnly('documents:pdf'));
      return;
    }

    const trimmed = fullText.length > MAX_TEXT_LENGTH ? `${fullText.slice(0, MAX_TEXT_LENGTH)}\n...(обрезано)` : fullText;
    await ctx.reply(`${TITLE}\n\n✅ Распознанный текст:\n\n${escapeMarkdown(trimmed)}`, {
      parse_mode: 'Markdown',
      ...backOnly('documents:pdf'),
    });
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMessage);
    console.error('ocrPdf error:', err);
    if (err instanceof ToolUnavailableError) {
      await ctx.reply('⚠️ Распознавание PDF временно недоступно: на сервере не установлен Ghostscript.', backOnly('documents:pdf'));
    } else {
      await ctx.reply('⚠️ Не удалось распознать текст в документе.', backOnly('documents:pdf'));
    }
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

function registerActions(bot) {
  bot.action('doc:tool:ocrPdf', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, handleFileInput };
