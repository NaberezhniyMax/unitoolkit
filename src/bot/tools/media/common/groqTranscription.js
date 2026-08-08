const fs = require('fs/promises');
const path = require('path');

const GROQ_TRANSCRIPTIONS_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const GROQ_MODEL = 'whisper-large-v3-turbo';

/**
 * Отправляет аудиофайл в Groq Whisper API и возвращает распознанный текст.
 * @param {string} inputPath - путь к аудиофайлу (mp3, wav, ogg, m4a, flac, webm и т.д. — до 25 МБ)
 * @returns {Promise<string>}
 */
async function transcribeWithGroq(inputPath) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error('GROQ_API_KEY не задан в .env.');
  }

  const buffer = await fs.readFile(inputPath);
  const form = new FormData();
  form.append('file', new Blob([buffer]), path.basename(inputPath));
  form.append('model', GROQ_MODEL);
  form.append('response_format', 'json');

  const response = await fetch(GROQ_TRANSCRIPTIONS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });

  if (!response.ok) {
    let details = `HTTP ${response.status}`;
    try {
      const errorBody = await response.json();
      details = errorBody?.error?.message || details;
    } catch (err) {
      // Ответ не в формате JSON — оставляем код статуса как есть
    }
    throw new Error(`Groq API вернул ошибку: ${details}`);
  }

  const data = await response.json();
  return (data.text || '').trim();
}

module.exports = { transcribeWithGroq };
