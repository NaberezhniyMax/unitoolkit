const fs = require('fs/promises');
const path = require('path');
const { ProviderError } = require('../errors');
const { request, ensureOk, OUT_OF_CREDITS } = require('../http');

// CloudConvert API v2: https://cloudconvert.com/api/v2
// Задача = job из трёх тасков: import/upload -> convert (или optimize) -> export/url.
// Включается, когда задан CLOUDCONVERT_API_KEY. CLOUDCONVERT_SANDBOX=1 - песочница (бесплатно, только тестовые файлы).
const NAME = 'cloudconvert';

const baseUrl = () => process.env.CLOUDCONVERT_API_URL
  || (process.env.CLOUDCONVERT_SANDBOX === '1' ? 'https://api.sandbox.cloudconvert.com/v2' : 'https://api.cloudconvert.com/v2');
const authHeaders = () => ({ Authorization: `Bearer ${process.env.CLOUDCONVERT_API_KEY}` });

const isConfigured = () => Boolean(process.env.CLOUDCONVERT_API_KEY);

// Что умеет провайдер: операция -> допустимые входные расширения и описание конвертации.
const OPS = {
  wordToPdf: { inputs: ['doc', 'docx'], convert: { output_format: 'pdf' } },
  pdfToWord: { inputs: ['pdf'], convert: { output_format: 'docx' } },
  compressPdf: { inputs: ['pdf'], optimize: { profile: 'web' } },
  toMarkdown: { inputs: ['pdf', 'doc', 'docx', 'odt', 'rtf', 'txt', 'html', 'htm', 'epub'], convert: { output_format: 'md' } },
};

const supports = (op, inputExt) => Boolean(OPS[op]?.inputs.includes(inputExt));

function buildTasks(op, inputExt) {
  const spec = OPS[op];
  const work = spec.optimize
    ? { operation: 'optimize', input: 'import', input_format: inputExt, ...spec.optimize }
    : { operation: 'convert', input: 'import', input_format: inputExt, ...spec.convert };
  return { import: { operation: 'import/upload' }, work, export: { operation: 'export/url', input: 'work' } };
}

async function waitForJob(jobId, deadline) {
  let delay = 1500;
  while (Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    const response = await ensureOk(await request(`${baseUrl()}/jobs/${jobId}`, { headers: authHeaders() }, 30 * 1000), 'CloudConvert: статус задачи');
    // eslint-disable-next-line no-await-in-loop
    const { data } = await response.json();
    if (data.status === 'finished') return data;
    if (data.status === 'error') {
      const failed = (data.tasks || []).find((t) => t.status === 'error');
      const message = `${failed?.code || ''} ${failed?.message || 'ошибка задачи'}`.trim();
      throw new ProviderError(`CloudConvert: ${message}`, OUT_OF_CREDITS.test(message) ? 'exhausted' : 'rejected');
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, delay); });
    delay = Math.min(4000, delay + 500);
  }
  throw new ProviderError('CloudConvert: превышено время ожидания', 'temporary');
}

/**
 * @returns {Promise<string>} путь к готовому файлу в outDir
 */
async function run(op, { inputPath, fileName, outDir, outExt, timeoutMs }) {
  const deadline = Date.now() + timeoutMs;
  const inputExt = path.extname(fileName).slice(1).toLowerCase();

  const created = await ensureOk(await request(`${baseUrl()}/jobs`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ tasks: buildTasks(op, inputExt), tag: 'toolkit' }),
  }), 'CloudConvert: создание задачи');
  const job = (await created.json()).data;

  try {
    const importTask = (job.tasks || []).find((t) => t.name === 'import');
    const form = importTask?.result?.form;
    if (!form?.url) throw new ProviderError('CloudConvert: нет адреса для загрузки', 'temporary');

    const body = new FormData();
    Object.entries(form.parameters || {}).forEach(([key, value]) => body.append(key, value));
    body.append('file', new Blob([await fs.readFile(inputPath)]), fileName);
    // Загрузка идёт на адрес хранилища CloudConvert из ответа: заголовок авторизации туда не нужен.
    await ensureOk(await request(form.url, { method: 'POST', body }, Math.max(30 * 1000, deadline - Date.now())), 'CloudConvert: загрузка файла');

    const finished = await waitForJob(job.id, deadline);
    const exported = (finished.tasks || []).find((t) => t.operation === 'export/url' && t.status === 'finished');
    const file = exported?.result?.files?.[0];
    if (!file?.url) throw new ProviderError('CloudConvert: результат не получен', 'rejected');

    const download = await ensureOk(await request(file.url, {}, Math.max(30 * 1000, deadline - Date.now())), 'CloudConvert: скачивание результата');
    const outPath = path.join(outDir, `cc-${Date.now()}.${outExt}`);
    await fs.writeFile(outPath, Buffer.from(await download.arrayBuffer()));
    return outPath;
  } finally {
    // Не оставляем файлы пользователя у провайдера до автоудаления (24 ч).
    request(`${baseUrl()}/jobs/${job.id}`, { method: 'DELETE', headers: authHeaders() }, 15 * 1000).catch(() => {});
  }
}

module.exports = { NAME, isConfigured, supports, run };
