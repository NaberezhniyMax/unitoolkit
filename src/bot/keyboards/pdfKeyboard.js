const { Markup } = require('telegraf');

function getPdfMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📄 Merge PDF', 'doc:tool:mergePdf')],
    [Markup.button.callback('✂️ Split PDF', 'doc:tool:splitPdf')],
    [Markup.button.callback('📑 Extract Pages', 'doc:tool:extractPages')],
    [Markup.button.callback('🗜 Compress PDF', 'doc:tool:compressPdf')],
    [Markup.button.callback('🧹 Remove Metadata', 'doc:tool:removeMetadata')],
    [Markup.button.callback('📄 PDF → Text', 'doc:tool:ocrPdf')],
    [Markup.button.callback('⬅️ Back', 'documents:home')],
  ]);
}

module.exports = { getPdfMenuKeyboard };
