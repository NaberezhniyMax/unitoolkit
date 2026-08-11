const { CONTENT_TOOL, handleContentText } = require('../../handlers/adminHandler');

// registerActions — no-op: callback-кнопки редактора контента регистрируются в
// adminHandler.js. Этот модуль существует только для того, чтобы textInputRouter мог
// найти обработчик текстового шага (добавление/удаление записи) по ключу
// awaitingInput.tool ('adminContent') — см. bot/tools/settings/adminBroadcast.js
// для того же паттерна.
module.exports = {
  TOOL_NAME: CONTENT_TOOL,
  registerActions: () => {},
  handleTextInput: handleContentText,
};
