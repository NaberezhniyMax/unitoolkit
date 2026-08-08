const { Markup } = require('telegraf');

function getDocumentsMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📕 PDF', 'documents:pdf')],
    [Markup.button.callback('🔄 Convert', 'documents:convert')],
    [Markup.button.callback('📊 Excel', 'documents:excel')],
    [Markup.button.callback('🔒 Security', 'documents:security')],
    [Markup.button.callback('📝 Text Tools', 'doc:tool:text')],
    [Markup.button.callback('🔀 Sort Tools', 'doc:tool:sortTools')],
    [Markup.button.callback('ℹ️ Info', 'doc:tool:documentInfo')],
    [Markup.button.callback('⬅️ Back', 'main:home')],
  ]);
}

module.exports = { getDocumentsMenuKeyboard };
