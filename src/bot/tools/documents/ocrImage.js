const { Markup } = require('telegraf');
const { createOcrWorker } = require('../../../utils/ocrWorker');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');

const TOOL_NAME = 'ocrImage';
const TITLE = '📷 *Image → Text*';
const DEFAULT_LANGUAGE = 'rus+eng';
const MAX_TEXT_LENGTH = 3500; // безопасный запас под лимит длины сообщения Telegram

const LANGUAGE_OPTIONS = [
  { code: 'rus+eng', label: '🇷🇺 + 🇬🇧 Русский и английский' },
  { code: 'rus', label: '🇷🇺 Только русский' },
  { code: 'eng', label: '🇬🇧 Только английский' },
];

function getLanguage(ctx) {
  return ctx.session.ocrLanguage || DEFAULT_LANGUAGE;
}

function languageMenuKeyboard() {
  const rows = LANGUAGE_OPTIONS.map((opt) => [Markup.button.callback(opt.label, `doc:ocr:lang:${opt.code}`)]);
  rows.push([Markup.button.callback('⬅ Назад', 'documents:ocr')]);
  return Markup.inlineKeyboard(rows);
}

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', {});
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте изображение с текстом (JPG/PNG).\nТекущий язык распознавания: *${getLanguage(ctx)}* (менять — «🌍 Выбрать язык»).\n\nОграничение размера: 20 МБ.`,
    { parse_mode: 'Markdown', ...backOnly('documents:ocr') },
  );
}

async function recognizeText(imagePath, language) {
  const worker = await createOcrWorker(language);
  try {
    const { data } = await worker.recognize(imagePath);
    return data.text.trim();
  } finally {
    await worker.terminate();
  }
}

async function handleFileInput(ctx, file) {
  const processingMessage = await sendProcessingMessage(ctx, '⏳ Распознаю текст...');
  try {
    const text = await recognizeText(file.localPath, getLanguage(ctx));
    await deleteProcessingMessage(ctx, processingMessage);

    if (!text) {
      await ctx.reply('⚠️ Текст на изображении не найден.', backOnly('documents:ocr'));
      return;
    }

    const trimmed = text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH)}\n...(обрезано)` : text;
    await ctx.reply(`${TITLE}\n\n✅ Распознанный текст:\n\n${trimmed}`, {
      parse_mode: 'Markdown',
      ...backOnly('documents:ocr'),
    });
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMessage);
    console.error('ocrImage error:', err);
    await ctx.reply('⚠️ Не удалось распознать текст на изображении.', backOnly('documents:ocr'));
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

function registerActions(bot) {
  bot.action('doc:tool:ocrImage', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });

  bot.action('doc:ocr:selectLanguage', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.editMessageText(`🌍 *Select Language*\n\nТекущий язык: *${getLanguage(ctx)}*\n\nВыберите язык распознавания:`, {
      parse_mode: 'Markdown',
      ...languageMenuKeyboard(),
    });
  });

  LANGUAGE_OPTIONS.forEach((opt) => {
    bot.action(`doc:ocr:lang:${opt.code}`, async (ctx) => {
      ctx.session.ocrLanguage = opt.code;
      await ctx.answerCbQuery(`Язык установлен: ${opt.code}`);
      await ctx.editMessageText(`✅ Язык распознавания установлен: *${opt.code}*`, {
        parse_mode: 'Markdown',
        ...backOnly('documents:ocr'),
      });
    });
  });
}

module.exports = { TOOL_NAME, registerActions, handleFileInput, getLanguage };
