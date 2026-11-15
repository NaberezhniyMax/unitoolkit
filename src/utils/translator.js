// Перевод англоязычного контента (факты, отмазки и т.п.) на русский без API-ключей.
// Основной сервис - публичная конечная точка Google Translate (translate.googleapis.com,
// client=gtx), запасной - MyMemory. Если оба недоступны, translate() возвращает исходный
// текст с флагом translated=false, поэтому вызывающий код никогда не остаётся без ответа.

const REQUEST_TIMEOUT_MS = 6000;
const MAX_TEXT_LENGTH = 1500;
const MYMEMORY_MAX_CHARS = 450; // у MyMemory лимит ~500 символов на запрос
const CACHE_LIMIT = 300;

const cache = new Map();

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function viaGoogle(text, from, to) {
  const url = 'https://translate.googleapis.com/translate_a/single'
    + `?client=gtx&sl=${encodeURIComponent(from)}&tl=${encodeURIComponent(to)}&dt=t&q=${encodeURIComponent(text)}`;
  const data = await fetchWithTimeout(url);
  const segments = Array.isArray(data?.[0]) ? data[0] : [];
  const result = segments.map((seg) => (Array.isArray(seg) ? seg[0] : '')).join('').trim();
  if (!result) throw new Error('empty google response');
  return result;
}

async function viaMyMemory(text, from, to) {
  const chunk = text.slice(0, MYMEMORY_MAX_CHARS);
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${encodeURIComponent(`${from}|${to}`)}`;
  const data = await fetchWithTimeout(url);
  const result = String(data?.responseData?.translatedText || '').trim();
  // MyMemory при исчерпании лимита возвращает служебное сообщение вместо перевода.
  if (!result || data?.responseStatus !== 200 || /MYMEMORY WARNING/i.test(result)) throw new Error('bad mymemory response');
  return result;
}

function remember(key, value) {
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, value);
}

/**
 * @param {string} text исходный текст
 * @param {{ from?: string, to?: string }} [options]
 * @returns {Promise<{ text: string, translated: boolean }>}
 */
async function translate(text, options = {}) {
  const { from = 'en', to = 'ru' } = options;
  const source = String(text ?? '').trim().slice(0, MAX_TEXT_LENGTH);
  if (!source) return { text: '', translated: false };

  const key = `${from}|${to}|${source}`;
  if (cache.has(key)) return { text: cache.get(key), translated: true };

  for (const provider of [viaGoogle, viaMyMemory]) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const result = await provider(source, from, to);
      remember(key, result);
      return { text: result, translated: true };
    } catch (err) {
      // пробуем следующий сервис
    }
  }

  return { text: source, translated: false };
}

module.exports = { translate };
