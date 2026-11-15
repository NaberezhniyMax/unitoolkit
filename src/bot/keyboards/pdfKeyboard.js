const { Markup } = require('telegraf');

function getPdfMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📄 Объединить PDF', 'doc:tool:mergePdf')],
    [Markup.button.callback('✂️ Разделить PDF', 'doc:tool:splitPdf')],
    [Markup.button.callback('📑 Извлечь страницы', 'doc:tool:extractPages')],
    [Markup.button.callback('🗜 Сжать PDF', 'doc:tool:compressPdf')],
    [Markup.button.callback('⬅ Назад', 'documents:home')],
  ]);
}

module.exports = { getPdfMenuKeyboard };
