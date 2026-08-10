const { readJson, writeJson } = require('./dataStore');

const FILE_NAME = 'errorLogs.json';
const MAX_ENTRIES = 200;

function loadLogs() {
  return readJson(FILE_NAME, []);
}

/**
 * Записывает ошибку в лог. Хранит только последние MAX_ENTRIES записей (старые
 * обрезаются), чтобы файл не рос неограниченно на долго работающем боте.
 */
function logError(err, context = {}) {
  try {
    const logs = loadLogs();
    logs.push({
      message: err?.message || String(err),
      stack: err?.stack || null,
      context,
      createdAt: new Date().toISOString(),
    });

    const trimmed = logs.slice(-MAX_ENTRIES);
    writeJson(FILE_NAME, trimmed);
  } catch (writeErr) {
    console.error('⚠️ Не удалось записать errorLogs.json:', writeErr.message);
  }
}

function getRecentErrors(limit = 20) {
  return loadLogs().slice(-limit).reverse();
}

function getErrorsCount() {
  return loadLogs().length;
}

function clearErrors() {
  writeJson(FILE_NAME, []);
}

module.exports = { logError, getRecentErrors, getErrorsCount, clearErrors };
