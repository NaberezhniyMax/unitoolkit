const { PAYMENT_REPLY_TOOL, handlePaymentMessageText } = require('../../handlers/adminHandler');

// registerActions - no-op: кнопки оплат регистрируются в handlers/adminPayments.js.
// Модуль нужен textInputRouter, чтобы найти обработчик текста сообщения по ключу
// awaitingInput.tool ('adminPaymentReply') - тот же паттерн, что у adminFeedbackReply.
module.exports = {
  TOOL_NAME: PAYMENT_REPLY_TOOL,
  registerActions: () => {},
  handleTextInput: handlePaymentMessageText,
};
