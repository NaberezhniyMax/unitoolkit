const fs = require('fs/promises');
const { PDFDocument } = require('pdf-lib');
const pdfParse = require('pdf-parse');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { formatBytes, cleanupWorkDir } = require('../../../utils/fileUtils');

const TOOL_NAME = 'documentInfo';
const TITLE = 'ℹ️ *Info*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', {});
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте документ (PDF, изображение и т.д.), чтобы получить его характеристики.\n\nОграничение размера: 20 МБ.`,
    { parse_mode: 'Markdown', ...backOnly('documents:home') },
  );
}

function readPdfVersion(buffer) {
  const header = buffer.subarray(0, 16).toString('latin1');
  const match = header.match(/%PDF-(\d\.\d)/);
  return match ? match[1] : 'неизвестно';
}

async function collectPdfInfo(buffer) {
  let pdfDoc;
  let isPasswordProtected = false;

  try {
    pdfDoc = await PDFDocument.load(buffer);
  } catch (err) {
    if (/encrypt/i.test(err.message)) {
      isPasswordProtected = true;
    } else {
      throw err;
    }
  }

  const info = {
    'Версия PDF': readPdfVersion(buffer),
    'Наличие пароля': isPasswordProtected ? 'да 🔒' : 'нет',
  };

  if (isPasswordProtected) {
    info['Дополнительно'] = 'документ защищён паролем - остальные характеристики недоступны без него';
    return info;
  }

  info['Количество страниц'] = String(pdfDoc.getPageCount());
  info.Автор = pdfDoc.getAuthor() || 'не указан';
  info['Дата создания'] = pdfDoc.getCreationDate()?.toISOString() || 'неизвестна';
  info['Дата изменения'] = pdfDoc.getModificationDate()?.toISOString() || 'неизвестна';

  const hasMetadata = Boolean(
    pdfDoc.getTitle() || pdfDoc.getAuthor() || pdfDoc.getSubject() || pdfDoc.getKeywords(),
  );
  info['Наличие метаданных'] = hasMetadata ? 'да' : 'нет';

  try {
    const parsed = await pdfParse(buffer);
    const text = parsed.text || '';
    const words = text.trim().split(/\s+/).filter(Boolean);
    const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    info['Количество слов'] = String(words.length);
    info['Количество символов'] = String(text.length);
    info['Количество абзацев'] = String(paragraphs.length);
  } catch (err) {
    info['Текстовая статистика'] = 'текстовый слой отсутствует или не распознан (возможно, это скан)';
  }

  return info;
}

async function showResult(ctx, file) {
  const buffer = await fs.readFile(file.localPath);
  const baseInfo = {
    'Имя файла': file.fileName,
    'Размер файла': formatBytes(file.fileSize),
    'Тип файла': file.mimeType || 'неизвестен',
  };

  let extraInfo = {};
  const isPdf = file.mimeType === 'application/pdf' || file.fileName.toLowerCase().endsWith('.pdf');

  if (isPdf) {
    try {
      extraInfo = await collectPdfInfo(buffer);
    } catch (err) {
      extraInfo = { Примечание: 'не удалось разобрать структуру PDF' };
    }
  } else {
    extraInfo = { Примечание: 'детальный анализ (страницы, метаданные) сейчас доступен только для PDF' };
  }

  const allInfo = { ...baseInfo, ...extraInfo };
  const text = Object.entries(allInfo)
    .map(([key, value]) => `*${key}:* ${value}`)
    .join('\n');

  await ctx.reply(`${TITLE}\n\n✅ Характеристики документа:\n\n${text}`, {
    parse_mode: 'Markdown',
    ...backOnly('documents:home'),
  });
}

function registerActions(bot) {
  bot.action('doc:tool:documentInfo', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleFileInput(ctx, file) {
  try {
    await showResult(ctx, file);
  } catch (err) {
    console.error('documentInfo error:', err);
    await ctx.reply('⚠️ Не удалось прочитать документ. Проверьте, что файл не повреждён.', backOnly('documents:home'));
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

module.exports = { TOOL_NAME, registerActions, handleFileInput };
