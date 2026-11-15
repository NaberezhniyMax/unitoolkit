const { getVideoMenuKeyboard } = require('../keyboards/videoKeyboard');
const { getAudioMenuKeyboard } = require('../keyboards/audioKeyboard');
const { getImagesMenuKeyboard } = require('../keyboards/imagesKeyboard');
const { getPdfMenuKeyboard } = require('../keyboards/pdfKeyboard');
const { getConvertMenuKeyboard } = require('../keyboards/convertKeyboard');
const { Markup } = require('telegraf');
const { getDocumentsMenuKeyboard } = require('../keyboards/documentsKeyboard');

/** Для присланного PDF показываем и операции из подменю PDF, и «Содержимое PDF» / «Защита PDF». */
function getPdfSuggestionKeyboard() {
  const pdfRows = getPdfMenuKeyboard().reply_markup.inline_keyboard.slice(0, -1); // без кнопки «Назад»
  return Markup.inlineKeyboard([
    ...pdfRows,
    [Markup.button.callback('📄 Содержимое PDF', 'doc:tool:ocrPdf')],
    [Markup.button.callback('🔒 Защита PDF', 'doc:tool:pdfSecurity')],
    [Markup.button.callback('⬅ Назад', 'documents:home')],
  ]);
}

const SECTION_SUGGESTIONS = {
  video: {
    intro: '🎥 Похоже, это видео! Вот что с ним можно сделать - выберите инструмент:',
    keyboard: getVideoMenuKeyboard,
  },
  audio: {
    intro: '🎵 Похоже, это аудио! Вот что с ним можно сделать - выберите инструмент:',
    keyboard: getAudioMenuKeyboard,
  },
  images: {
    intro: '🖼 Похоже, это изображение! Вот что с ним можно сделать - выберите инструмент:',
    keyboard: getImagesMenuKeyboard,
  },
  documentsPdf: {
    intro: '📕 Похоже, это PDF! Вот что с ним можно сделать - выберите инструмент:',
    keyboard: getPdfSuggestionKeyboard,
  },
  documentsConvert: {
    intro: '📝 Похоже, это документ Word! Вот что с ним можно сделать - выберите инструмент:',
    keyboard: getConvertMenuKeyboard,
  },
  documents: {
    intro: '📄 Не уверен, что это за файл - вот раздел Documents, там может найтись подходящий инструмент:',
    keyboard: getDocumentsMenuKeyboard,
  },
};

/**
 * Показывает подходящий раздел Toolkit для присланного вложения, когда ни один
 * инструмент не ждал файл от пользователя (то есть файл прислан "просто так").
 * @param {import('telegraf').Context} ctx
 * @param {keyof typeof SECTION_SUGGESTIONS} sectionKey
 */
async function suggestSectionForAttachment(ctx, sectionKey) {
  const suggestion = SECTION_SUGGESTIONS[sectionKey] || SECTION_SUGGESTIONS.documents;
  await ctx.reply(suggestion.intro, {
    parse_mode: 'Markdown',
    ...suggestion.keyboard(),
  });
}

module.exports = { suggestSectionForAttachment };
