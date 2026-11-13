const { ERROR_SEARCH_TOOL, handleErrorSearchText } = require('../../handlers/adminHandler');

// registerActions - no-op: кнопки журнала ошибок регистрируются в handlers/adminErrors.js.
// Модуль нужен textInputRouter, чтобы найти обработчик текстового шага поиска по ключу
// awaitingInput.tool ('adminErrorSearch') - тот же паттерн, что у adminBroadcast.
module.exports = {
  TOOL_NAME: ERROR_SEARCH_TOOL,
  registerActions: () => {},
  handleTextInput: handleErrorSearchText,
};
