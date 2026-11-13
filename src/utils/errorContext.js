const { AsyncLocalStorage } = require('async_hooks');

// Контекст ТЕКУЩЕГО апдейта Telegram. Нужен, чтобы любое место кода (в том числе глубокие
// хелперы без доступа к ctx) могло залогировать ошибку с правильным пользователем/модулем,
// а счётчик операций - понять, что в рамках этого апдейта что-то пошло не так.
const storage = new AsyncLocalStorage();

function runWithContext(ctx, fn) {
  return storage.run({ ctx, failed: false, warned: false, operationCounted: false }, fn);
}

function getStore() {
  return storage.getStore() || null;
}

module.exports = { runWithContext, getStore };
