const { getVideoMenuKeyboard } = require('../keyboards/videoKeyboard');
const { getAudioMenuKeyboard } = require('../keyboards/audioKeyboard');
const { getImagesMenuKeyboard } = require('../keyboards/imagesKeyboard');
const { getPdfMenuKeyboard } = require('../keyboards/pdfKeyboard');
const { getConvertMenuKeyboard } = require('../keyboards/convertKeyboard');
const { getExcelMenuKeyboard } = require('../keyboards/excelKeyboard');
const { getDocumentsMenuKeyboard } = require('../keyboards/documentsKeyboard');

const SECTION_SUGGESTIONS = {
  video: {
    intro: '🎥 Похоже, это видео! Вот что с ним можно сделать — выберите инструмент и пришлите файл ещё раз:',
    keyboard: getVideoMenuKeyboard,
  },
  audio: {
    intro: '🎵 Похоже, это аудио! Вот что с ним можно сделать — выберите инструмент и пришлите файл ещё раз:',
    keyboard: getAudioMenuKeyboard,
  },
  images: {
    intro: '🖼 Похоже, это изображение! Вот что с ним можно сделать — выберите инструмент и пришлите файл ещё раз:',
    keyboard: getImagesMenuKeyboard,
  },
  documentsPdf: {
    intro: '📕 Похоже, это PDF! Вот что с ним можно сделать — выберите инструмент и пришлите файл ещё раз:',
    keyboard: getPdfMenuKeyboard,
  },
  documentsConvert: {
    intro: '📝 Похоже, это документ Word! Вот что с ним можно сделать — выберите инструмент и пришлите файл ещё раз:',
    keyboard: getConvertMenuKeyboard,
  },
  documentsExcel: {
    intro: '📊 Похоже, это таблица! Вот что с ней можно сделать — выберите инструмент и пришлите файл ещё раз:',
    keyboard: getExcelMenuKeyboard,
  },
  documents: {
    intro: '📄 Не уверен, что это за файл — вот раздел Documents, там может найтись подходящий инструмент:',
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
