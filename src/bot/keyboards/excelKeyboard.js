const { Markup } = require('telegraf');

function getExcelMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('👁 Просмотр XLSX', 'doc:tool:xlsxView')],
    [Markup.button.callback('📑 Список листов', 'doc:tool:xlsxListSheets')],
    [Markup.button.callback('📋 Экспорт листа в CSV', 'doc:tool:xlsxExportSheet')],
    [Markup.button.callback('⬅ Назад', 'documents:home')],
  ]);
}

module.exports = { getExcelMenuKeyboard };
