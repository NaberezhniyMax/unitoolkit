const fs = require('fs/promises');

const POOF_API_URL = 'https://api.poof.bg/v1/remove';

/**
 * Отправляет изображение в Poof (https://poof.bg) и возвращает PNG с прозрачным фоном.
 * Используется как облачный fallback, когда локальный rembg не установлен на сервере.
 * @param {string} inputPath - путь к исходному изображению
 * @returns {Promise<Buffer>}
 */
async function removeBackgroundViaPoofApi(inputPath) {
  const apiKey = process.env.POOF_API_KEY;
  if (!apiKey) {
    throw new Error('POOF_API_KEY не задан в .env.');
  }

  const buffer = await fs.readFile(inputPath);
  const form = new FormData();
  form.append('image_file', new Blob([buffer]), 'image.jpg');
  // ВАЖНО: у Poof параметр size — enum (full/preview/small/medium/large), значения
  // "auto" не существует (это соглашение remove.bg, а не Poof) — раньше это приводило
  // к ошибке "Invalid parameters" на каждый запрос. full — это и есть значение по
  // умолчанию, поэтому параметр просто не передаём.

  const response = await fetch(POOF_API_URL, {
    method: 'POST',
    headers: { 'x-api-key': apiKey },
    body: form,
  });

  if (!response.ok) {
    let details = `HTTP ${response.status}`;
    try {
      const errorBody = await response.json();
      const rawError = errorBody?.error ?? errorBody?.message ?? errorBody;
      if (typeof rawError === 'string') {
        details = rawError;
      } else if (rawError && typeof rawError === 'object') {
        details = rawError.message || rawError.code || JSON.stringify(rawError);
      }
    } catch (err) {
      // Ответ не в формате JSON (например, пустое тело) — оставляем код статуса как есть
    }
    throw new Error(`Poof API вернул ошибку: ${details}`);
  }

  return Buffer.from(await response.arrayBuffer());
}

module.exports = { removeBackgroundViaPoofApi };
