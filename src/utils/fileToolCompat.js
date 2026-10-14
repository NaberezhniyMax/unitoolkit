/**
 * Какие "разделы" (sectionKey из attachmentDetector) принимает каждый файловый
 * инструмент. Нужно, чтобы ранее присланный файл подставлялся только в инструмент,
 * который с ним справится: PDF - в Compress PDF, но не в Word → PDF.
 *
 * Для медиа-инструментов список выводится из mediaType (см. sectionsForMediaType),
 * поэтому здесь описаны только документы и "штучные" инструменты.
 * Инструмент, которого нет ни здесь, ни в ACCEPTS_SECTIONS, файл автоматически НЕ получает -
 * это безопасное значение по умолчанию.
 */
const ALL_SECTIONS = ['video', 'audio', 'images', 'documentsPdf', 'documentsConvert', 'documentsExcel', 'documents'];

const FILE_TOOL_SECTIONS = {
  // Documents → PDF
  mergePdf: ['documentsPdf'],
  splitPdf: ['documentsPdf'],
  extractPages: ['documentsPdf'],
  compressPdf: ['documentsPdf'],
  removeMetadata: ['documentsPdf'],
  pdfToImage: ['documentsPdf'],
  pdfToWord: ['documentsPdf'],
  ocrPdf: ['documentsPdf'],
  pdfSecurity: ['documentsPdf'],
  // Documents → Convert / Excel / Info
  wordToPdf: ['documentsConvert'],
  txtToPdf: ['documents'],
  xlsxViewer: ['documentsExcel'],
  documentInfo: ALL_SECTIONS,
  // Работа с картинками из раздела Documents
  imageToPdf: ['images'],
  // Мемы и демотиваторы принимают фото
  memeGenerator: ['images'],
  demotivator: ['images'],
};

const MEDIA_TYPE_SECTIONS = {
  video: ['video'],
  audio: ['audio'],
  image: ['images'],
  // Стикеры приходят из Telegram с sectionKey 'images' (см. documentInputRouter)
  sticker: ['images'],
};

function sectionsForMediaType(mediaType) {
  return MEDIA_TYPE_SECTIONS[mediaType] || [];
}

/**
 * @param {object} tool - модуль инструмента
 * @returns {string[]|null} список sectionKey или null, если инструмент не умеет получать файл автоматически
 */
function getAcceptedSections(tool) {
  if (!tool) return null;
  return tool.ACCEPTS_SECTIONS || FILE_TOOL_SECTIONS[tool.TOOL_NAME] || null;
}

module.exports = { FILE_TOOL_SECTIONS, sectionsForMediaType, getAcceptedSections };
