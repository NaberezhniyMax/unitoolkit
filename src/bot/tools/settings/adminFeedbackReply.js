const { FEEDBACK_REPLY_TOOL, handleFeedbackReplyText } = require('../../handlers/adminHandler');

// registerActions - no-op: кнопки отзывов регистрируются в handlers/adminFeedback.js.
// Модуль нужен textInputRouter, чтобы найти обработчик текста ответа по ключу
// awaitingInput.tool ('adminFeedbackReply') - тот же паттерн, что у adminBroadcast.
module.exports = {
  TOOL_NAME: FEEDBACK_REPLY_TOOL,
  registerActions: () => {},
  handleTextInput: handleFeedbackReplyText,
};
