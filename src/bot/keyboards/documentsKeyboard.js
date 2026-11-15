const { Markup } = require('telegraf');

// Верхний уровень раздела: «Содержимое PDF», «Защита PDF» и «Работа с текстом» - сразу
// инструменты, «PDF» и «Конвертация» - подменю с несколькими операциями.
function getDocumentsMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📕 PDF', 'documents:pdf')],
    [Markup.button.callback('📄 Содержимое PDF', 'doc:tool:ocrPdf')],
    [Markup.button.callback('🔄 Конвертация', 'documents:convert')],
    [Markup.button.callback('🔒 Защита PDF', 'doc:tool:pdfSecurity')],
    [Markup.button.callback('📝 Работа с текстом', 'doc:tool:text')],
    [Markup.button.callback('⬅ Назад', 'main:home')],
  ]);
}

module.exports = { getDocumentsMenuKeyboard };
