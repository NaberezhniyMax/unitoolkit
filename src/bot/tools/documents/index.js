const mergePdf = require('./mergePdf');
const splitPdf = require('./splitPdf');
const extractPages = require('./extractPages');
const compressPdf = require('./compressPdf');
const imageToPdf = require('./imageToPdf');
const pdfToImage = require('./pdfToImage');
const wordToPdf = require('./wordToPdf');
const pdfToWord = require('./pdfToWord');
const txtToPdf = require('./txtToPdf');
const ocrPdf = require('./ocrPdf');
const pdfSecurity = require('./pdfSecurity');
const textTools = require('./textTools');
const toMd = require('./toMd');

// Ключи должны совпадать с TOOL_NAME внутри каждого модуля —
// по этому ключу textInputRouter и documentInputRouter находят нужный обработчик
module.exports = {
  mergePdf,
  splitPdf,
  extractPages,
  compressPdf,
  imageToPdf,
  pdfToImage,
  wordToPdf,
  pdfToWord,
  txtToPdf,
  ocrPdf,
  pdfSecurity,
  textTools,
  toMd,
};
