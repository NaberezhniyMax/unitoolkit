const { ProviderError } = require('./errors');

const OUT_OF_CREDITS = /credit|quota|payment required|insufficient|balance/i;

/** fetch с таймаутом; сетевые сбои превращает в ProviderError('temporary'). */
async function request(url, options = {}, timeoutMs = 60 * 1000) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new ProviderError(`сеть: ${err.cause?.code || err.message}`, 'temporary');
  }
}

/** По HTTP-статусу и тексту ответа решает, что произошло с провайдером. */
function classifyHttp(status, text = '') {
  if (status === 402) return 'exhausted';
  if (status === 401) return 'auth';
  if (status === 403) return OUT_OF_CREDITS.test(text) ? 'exhausted' : 'auth';
  if (status === 429) return OUT_OF_CREDITS.test(text) ? 'exhausted' : 'temporary';
  if (status >= 500) return 'temporary';
  return OUT_OF_CREDITS.test(text) ? 'exhausted' : 'rejected';
}

/** Бросает ProviderError, если ответ неуспешный. Текст ответа обрезается и в сообщение попадает без ключей. */
async function ensureOk(response, what) {
  if (response.ok) return response;
  const text = (await response.text().catch(() => '')).slice(0, 300).replace(/\s+/g, ' ');
  throw new ProviderError(`${what}: HTTP ${response.status}${text ? ` ${text}` : ''}`, classifyHttp(response.status, text), response.status);
}

module.exports = { request, ensureOk, classifyHttp, OUT_OF_CREDITS };
