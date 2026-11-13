const { getStore } = require('./errorContext');
const { incrementOperations } = require('./userStore');

/**
 * Засчитывает пользователю одну выполненную операцию (обработка файла/текста, скачивание).
 * Не засчитывает, если в рамках этого же апдейта зафиксирована ошибка (console.error) либо
 * бот ответил сообщением-предупреждением/ошибкой (⚠️ ❌ 🚧 - принятое в проекте соглашение,
 * по нему же работает автоудаление), и не даёт посчитать один апдейт дважды.
 */
function countOperation(ctx) {
  const store = getStore();

  if (store) {
    if (store.failed || store.warned || store.operationCounted) return false;
    store.operationCounted = true;
  }

  incrementOperations(ctx?.from?.id);
  return true;
}

module.exports = { countOperation };
