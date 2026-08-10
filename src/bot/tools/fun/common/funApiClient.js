const DEFAULT_TIMEOUT_MS = 8000;

class FunApiError extends Error {}

/**
 * Выполняет GET/POST-запрос к внешнему API и возвращает распарсенный JSON.
 * Общий помощник для всех инструментов раздела Fun — единообразная обработка
 * таймаутов и не-200 ответов, чтобы каждый инструмент не дублировал эту логику.
 * @param {string} url
 * @param {object} [options]
 * @param {number} [options.timeoutMs]
 * @returns {Promise<any>}
 */
async function fetchJson(url, options = {}) {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...fetchOptions } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(url, { ...fetchOptions, signal: controller.signal });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new FunApiError('Превышено время ожидания ответа сервера.');
    }
    throw new FunApiError('Не удалось подключиться к серверу.');
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    throw new FunApiError(`Сервер вернул ошибку HTTP ${response.status}.`);
  }

  try {
    return await response.json();
  } catch (err) {
    throw new FunApiError('Сервер вернул некорректный ответ.');
  }
}

module.exports = { fetchJson, FunApiError };
