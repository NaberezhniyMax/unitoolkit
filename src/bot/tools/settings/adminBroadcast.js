const { BROADCAST_TOOL, handleBroadcastText } = require('../../handlers/adminHandler');

// registerActions — no-op: callback-кнопки Broadcast регистрируются в adminHandler.js.
// Этот модуль существует только для того, чтобы textInputRouter мог найти обработчик
// текстового шага рассылки по ключу awaitingInput.tool ('adminBroadcast').
module.exports = {
  TOOL_NAME: BROADCAST_TOOL,
  registerActions: () => {},
  handleTextInput: handleBroadcastText,
};
