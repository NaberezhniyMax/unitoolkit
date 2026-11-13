const { Markup } = require('telegraf');

function getDocumentsMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📕 PDF', 'documents:pdf')],
    [Markup.button.callback('🔄 Конвертация', 'documents:convert')],
    [Markup.button.callback('📊 Excel', 'documents:excel')],
    [Markup.button.callback('🔒 Защита PDF', 'documents:security')],
    [Markup.button.callback('📝 Работа с текстом', 'doc:tool:text')],
    [Markup.button.callback('🔀 Сортировка строк', 'doc:tool:sortTools')],
    [Markup.button.callback('ℹ️ Информация о файле', 'doc:tool:documentInfo')],
    [Markup.button.callback('⬅ Назад', 'main:home')],
  ]);
}

module.exports = { getDocumentsMenuKeyboard };
