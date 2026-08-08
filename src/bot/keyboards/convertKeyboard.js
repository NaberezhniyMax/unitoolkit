const { Markup } = require('telegraf');

function getConvertMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🖼 Image → PDF', 'doc:tool:imageToPdf')],
    [Markup.button.callback('📄 PDF → Image', 'doc:tool:pdfToImage')],
    [Markup.button.callback('📝 Word → PDF', 'doc:tool:wordToPdf')],
    [Markup.button.callback('📄 PDF → Word', 'doc:tool:pdfToWord')],
    [Markup.button.callback('📋 TXT → PDF', 'doc:tool:txtToPdf')],
    [Markup.button.callback('⬅️ Back', 'documents:home')],
  ]);
}

module.exports = { getConvertMenuKeyboard };
