const http = require('http');
const https = require('https');
const { URL } = require('url');

const DEFAULT_TIMEOUT_MS = 8000;
const MAX_BODY_BYTES = 300 * 1024; // ограничиваем, чтобы не тащить в память гигантские ответы
const MAX_REDIRECTS = 5;

class RequestTimeoutError extends Error {
  constructor() {
    super('Превышено время ожидания ответа сервера.');
    this.name = 'RequestTimeoutError';
  }
}

/**
 * Нормализует пользовательский ввод в валидный URL. Если протокол не указан,
 * по умолчанию подставляется https://.
 * @param {string} raw
 * @returns {URL}
 */
function normalizeUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) throw new Error('empty url');

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return new URL(withProtocol);
}

/**
 * Выполняет один HTTP(S)-запрос без следования редиректам.
 * @param {URL} url
 * @param {object} [options]
 * @param {string} [options.method]
 * @param {object} [options.headers]
 * @param {string} [options.body]
 * @param {number} [options.timeoutMs]
 * @returns {Promise<{statusCode:number, statusMessage:string, headers:object, rawHeaders:string[], body:string, timeMs:number, protocol:string}>}
 */
function requestOnce(url, options = {}) {
  const { method = 'GET', headers = {}, body, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const transport = url.protocol === 'http:' ? http : https;

  return new Promise((resolve, reject) => {
    const startedAt = Date.now();

    const req = transport.request(
      url,
      {
        method,
        headers: {
          'User-Agent': 'ToolkitBot-NetworkTools/1.0',
          ...headers,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        let receivedBytes = 0;

        res.on('data', (chunk) => {
          receivedBytes += chunk.length;
          if (receivedBytes <= MAX_BODY_BYTES) {
            chunks.push(chunk);
          } else {
            res.destroy();
          }
        });

        res.on('end', () => {
          resolve({
            statusCode: res.statusCode,
            statusMessage: res.statusMessage || '',
            headers: res.headers,
            rawHeaders: res.rawHeaders,
            body: Buffer.concat(chunks).toString('utf8'),
            timeMs: Date.now() - startedAt,
            protocol: url.protocol.replace(':', ''),
          });
        });

        res.on('error', reject);
      },
    );

    req.on('timeout', () => {
      req.destroy(new RequestTimeoutError());
    });

    req.on('error', (err) => {
      reject(err);
    });

    if (body) req.write(body);
    req.end();
  });
}

/**
 * Выполняет запрос, следуя редиректам (3xx + Location) до maxRedirects раз.
 * @param {string} rawUrl
 * @param {object} [options]
 * @returns {Promise<object & {finalUrl:string, redirectChain:string[]}>}
 */
async function requestWithRedirects(rawUrl, options = {}) {
  const { maxRedirects = MAX_REDIRECTS } = options;
  let currentUrl = normalizeUrl(rawUrl);
  const redirectChain = [];

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const result = await requestOnce(currentUrl, options);

    if ([301, 302, 303, 307, 308].includes(result.statusCode) && result.headers.location) {
      redirectChain.push(currentUrl.href);
      currentUrl = new URL(result.headers.location, currentUrl);
      continue;
    }

    return { ...result, finalUrl: currentUrl.href, redirectChain };
  }

  throw new Error('Слишком много редиректов.');
}

module.exports = { normalizeUrl, requestOnce, requestWithRedirects, RequestTimeoutError, MAX_REDIRECTS };
