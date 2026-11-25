const { Markup } = require('telegraf');

function getConvertMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🖼 Фото → PDF', 'doc:tool:imageToPdf')],
    [Markup.button.callback('📄 PDF → Фото', 'doc:tool:pdfToImage')],
    [Markup.button.callback('📝 Word → PDF', 'doc:tool:wordToPdf')],
    [Markup.button.callback('📄 PDF → Word', 'doc:tool:pdfToWord')],
    [Markup.button.callback('📋 TXT → PDF', 'doc:tool:txtToPdf')],
    [Markup.button.callback('🧠 To MD (LLM)', 'doc:tool:toMd')],
    [Markup.button.callback('⬅ Назад', 'documents:home')],
  ]);
}

module.exports = { getConvertMenuKeyboard };
