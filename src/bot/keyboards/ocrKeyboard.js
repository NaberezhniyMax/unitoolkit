const { Markup } = require('telegraf');

function getOcrMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📷 Image → Text', 'doc:tool:ocrImage')],
    [Markup.button.callback('📄 PDF → Text', 'doc:tool:ocrPdf')],
    [Markup.button.callback('🌍 Select Language', 'doc:ocr:selectLanguage')],
    [Markup.button.callback('⬅️ Back', 'documents:home')],
  ]);
}

module.exports = { getOcrMenuKeyboard };
