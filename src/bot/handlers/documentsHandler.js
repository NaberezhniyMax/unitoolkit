const { getDocumentsMenuKeyboard } = require('../keyboards/documentsKeyboard');
const { getPdfMenuKeyboard } = require('../keyboards/pdfKeyboard');
const { getConvertMenuKeyboard } = require('../keyboards/convertKeyboard');
const { getExcelMenuKeyboard } = require('../keyboards/excelKeyboard');
const { getSecurityMenuKeyboard } = require('../keyboards/securityKeyboard');
const {
  DOCUMENTS_MENU_MESSAGE,
  DOCUMENTS_PDF_MENU_MESSAGE,
  DOCUMENTS_CONVERT_MENU_MESSAGE,
  DOCUMENTS_EXCEL_MENU_MESSAGE,
  DOCUMENTS_SECURITY_MENU_MESSAGE,
} = require('../../utils/messages');
const { clearAwaitingInput } = require('../../utils/session');
const { renderMenu } = require('../../utils/navigation');
const documentsTools = require('../tools/documents');

const CATEGORY_MENUS = {
  pdf: { message: DOCUMENTS_PDF_MENU_MESSAGE, keyboard: getPdfMenuKeyboard },
  convert: { message: DOCUMENTS_CONVERT_MENU_MESSAGE, keyboard: getConvertMenuKeyboard },
  excel: { message: DOCUMENTS_EXCEL_MENU_MESSAGE, keyboard: getExcelMenuKeyboard },
  security: { message: DOCUMENTS_SECURITY_MENU_MESSAGE, keyboard: getSecurityMenuKeyboard },
};

function registerDocumentsHandlers(bot) {
  bot.action('main:documents', async (ctx) => {
    clearAwaitingInput(ctx);
    await ctx.answerCbQuery();
    await renderMenu(ctx, DOCUMENTS_MENU_MESSAGE, {
      parse_mode: 'Markdown',
      ...getDocumentsMenuKeyboard(),
    });
  });

  bot.action('documents:home', async (ctx) => {
    clearAwaitingInput(ctx);
    await ctx.answerCbQuery();
    await renderMenu(ctx, DOCUMENTS_MENU_MESSAGE, {
      parse_mode: 'Markdown',
      ...getDocumentsMenuKeyboard(),
    });
  });

  Object.entries(CATEGORY_MENUS).forEach(([category, { message, keyboard }]) => {
    bot.action(`documents:${category}`, async (ctx) => {
      clearAwaitingInput(ctx);
      await ctx.answerCbQuery();
      await renderMenu(ctx, message, {
        parse_mode: 'Markdown',
        ...keyboard(),
      });
    });
  });

  Object.values(documentsTools).forEach((tool) => {
    tool.registerActions(bot);
  });
}

module.exports = { registerDocumentsHandlers };
