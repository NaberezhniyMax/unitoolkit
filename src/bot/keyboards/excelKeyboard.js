const { Markup } = require('telegraf');

function getExcelMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('👁 View XLSX', 'doc:tool:xlsxView')],
    [Markup.button.callback('📑 List Sheets', 'doc:tool:xlsxListSheets')],
    [Markup.button.callback('📋 Export Sheet', 'doc:tool:xlsxExportSheet')],
    [Markup.button.callback('⬅️ Back', 'documents:home')],
  ]);
}

module.exports = { getExcelMenuKeyboard };
