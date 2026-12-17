const fs = require('fs/promises');
const path = require('path');
const { ProviderError } = require('../errors');
const { request, ensureOk } = require('../http');

// iLoveAPI (iLovePDF): https://www.iloveapi.com/docs/api-reference
// Четыре шага: start -> upload -> process -> download. Авторизация - секретный ключ проекта в заголовке X-Api-Key
// (подходит для серверного кода; не работает, если у проекта включено ограничение по домену).
// Включается, когда задан ILOVEPDF_SECRET_KEY. ILOVEPDF_REGION (eu, us, ...) - необязательно.
const NAME = 'ilovepdf';

const apiUrl = () => process.env.ILOVEPDF_API_URL || 'https://api.ilovepdf.com';
const authHeaders = () => ({ 'X-Api-Key': process.env.ILOVEPDF_SECRET_KEY });

const isConfigured = () => Boolean(process.env.ILOVEPDF_SECRET_KEY);

// Word -> PDF и "PDF -> Word" у iLovePDF устроены по-разному: офисный конвертер есть только в сторону PDF.
const OPS = {
  wordToPdf: { inputs: ['doc', 'docx'], tool: 'officepdf', params: {} },
  compressPdf: { inputs: ['pdf'], tool: 'compress', params: { compression_level: 'recommended' } },
  toMarkdown: { inputs: ['pdf'], tool: 'pdfmarkdown', params: {} }, // ИИ-инструмент, расходует больше кредитов
  // Извлечение страниц: split по диапазонам с merge_after - все выбранные страницы приходят одним PDF.
  extractPages: { inputs: ['pdf'], tool: 'split', params: (job) => ({ split_mode: 'ranges', ranges: job.ranges, merge_after: true }) },
};

const supports = (op, inputExt) => Boolean(OPS[op]?.inputs.includes(inputExt));

async function run(op, job) {
  const { inputPath, fileName, outDir, outExt, timeoutMs } = job;
  const spec = OPS[op];
  if (op === 'extractPages' && !/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(String(job.ranges || ''))) throw new ProviderError('iLovePDF: не заданы страницы', 'rejected');
  const extra = typeof spec.params === 'function' ? spec.params(job) : spec.params;
  const region = process.env.ILOVEPDF_REGION ? `/${process.env.ILOVEPDF_REGION}` : '';

  const started = await ensureOk(await request(`${apiUrl()}/v1/start/${spec.tool}${region}`, { headers: authHeaders() }, 30 * 1000), 'iLovePDF: старт задачи');
  const { server, task, remaining_credits: remaining } = await started.json();
  if (!server || !task) throw new ProviderError('iLovePDF: пустой ответ при старте', 'temporary');
  // Кредиты кончились: не тратим время на загрузку, сразу уступаем следующему провайдеру.
  if (Number.isFinite(remaining) && remaining <= 0) throw new ProviderError('iLovePDF: кредиты закончились', 'exhausted');

  const host = server.startsWith('http') ? server : `https://${server}`;
  try {
    const upload = new FormData();
    upload.append('task', task);
    upload.append('file', new Blob([await fs.readFile(inputPath)]), fileName);
    const uploaded = await ensureOk(await request(`${host}/v1/upload`, { method: 'POST', headers: authHeaders(), body: upload }, timeoutMs), 'iLovePDF: загрузка файла');
    const { server_filename: serverFilename } = await uploaded.json();

    await ensureOk(await request(`${host}/v1/process`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ task, tool: spec.tool, files: [{ server_filename: serverFilename, filename: fileName }], ...extra }),
    }, timeoutMs), 'iLovePDF: обработка');

    const download = await ensureOk(await request(`${host}/v1/download/${task}`, { headers: authHeaders() }, timeoutMs), 'iLovePDF: скачивание результата');
    const bytes = Buffer.from(await download.arrayBuffer());
    // Несколько результатов приходят ZIP-архивом - наши операции дают один файл, поэтому архив считаем неудачей.
    if (bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b && outExt !== 'docx') {
      throw new ProviderError('iLovePDF: вместо одного файла получен архив', 'rejected');
    }
    const outPath = path.join(outDir, `ilovepdf-${Date.now()}.${outExt}`);
    await fs.writeFile(outPath, bytes);
    return outPath;
  } finally {
    request(`${host}/v1/task/${task}`, { method: 'DELETE', headers: authHeaders() }, 15 * 1000).catch(() => {});
  }
}

module.exports = { NAME, isConfigured, supports, run };
