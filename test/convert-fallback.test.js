// Запуск: node --test test/   (нужен Node 18+; база для статистики - временный файл)
process.env.DB_PATH = require('path').join(require('os').tmpdir(), `convtest-${process.pid}.db`);
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const hits = { cc: 0, ilove: 0 };
const mode = { cc: 'ok', ilove: 'ok' };
let port;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (code, body, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
  const drain = (cb) => { const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => cb(Buffer.concat(chunks))); };

  // ---- CloudConvert
  if (url.pathname === '/cc/jobs' && req.method === 'POST') {
    return drain(() => {
      hits.cc += 1;
      if (mode.cc === '402') return send(402, { message: 'Payment required' });
      if (mode.cc === '422') return send(422, { message: 'Invalid operation' });
      return send(201, { data: { id: 'job1', status: 'waiting', tasks: [{ name: 'import', operation: 'import/upload', status: 'waiting', result: { form: { url: `http://127.0.0.1:${port}/cc/upload`, parameters: { key: 'abc' } } } }] } });
    });
  }
  if (url.pathname === '/cc/upload') return drain(() => send(201, {}));
  if (url.pathname === '/cc/jobs/job1' && req.method === 'GET') return send(200, { data: { id: 'job1', status: 'finished', tasks: [{ name: 'export', operation: 'export/url', status: 'finished', result: { files: [{ url: `http://127.0.0.1:${port}/cc/file` }] } }] } });
  if (url.pathname === '/cc/jobs/job1' && req.method === 'DELETE') return send(204, '');
  if (url.pathname === '/cc/file') return send(200, 'CC-RESULT', { 'Content-Type': 'application/octet-stream' });

  // ---- iLovePDF
  if (url.pathname.startsWith('/ilove/v1/start/')) {
    hits.ilove += 1;
    if (mode.ilove === '401') return send(401, { error: { message: 'Unauthorized' } });
    return send(200, { server: `http://127.0.0.1:${port}/ilove`, task: 't1', remaining_credits: mode.ilove === 'nocredits' ? 0 : 100 });
  }
  if (url.pathname === '/ilove/v1/upload') return drain(() => send(200, { server_filename: 'srv.docx' }));
  if (url.pathname === '/ilove/v1/process') return drain(() => send(200, { status: 'TaskSuccess' }));
  if (url.pathname === '/ilove/v1/download/t1') return send(200, 'ILOVE-RESULT', { 'Content-Type': 'application/octet-stream' });
  if (url.pathname === '/ilove/v1/task/t1') return send(200, {});
  return send(404, {});
});

let convert;
test.before(async () => {
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  port = server.address().port;
  process.env.CLOUDCONVERT_API_KEY = 'cc-key';
  process.env.CLOUDCONVERT_API_URL = `http://127.0.0.1:${port}/cc`;
  process.env.ILOVEPDF_SECRET_KEY = 'il-key';
  process.env.ILOVEPDF_API_URL = `http://127.0.0.1:${port}/ilove`;
  convert = require('../src/services/convert');
});
test.after(() => { server.close(); });
test.beforeEach(() => { hits.cc = 0; hits.ilove = 0; mode.cc = 'ok'; mode.ilove = 'ok'; convert.resetCooldowns(); delete process.env.CONVERT_PROVIDERS; });

function job(name = 'a.docx', bytes = 'DOCX') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-'));
  const inputPath = path.join(dir, name);
  fs.writeFileSync(inputPath, bytes);
  let localCalls = 0;
  return { inputPath, fileName: name, outDir: dir, local: async () => { localCalls += 1; const p = path.join(dir, 'local.out'); fs.writeFileSync(p, 'LOCAL-RESULT'); return p; }, calls: () => localCalls };
}
const read = (r) => fs.readFileSync(r.path, 'utf8');

test('первый провайдер доступен - используется он', async () => {
  const r = await convert.convertWithFallback('wordToPdf', job());
  assert.strictEqual(r.via, 'cloudconvert', JSON.stringify(convert.providersStatus().map((p) => p.lastError)));
  assert.strictEqual(read(r), 'CC-RESULT');
});

test('лимит CloudConvert исчерпан (402) - переход на iLovePDF, затем CloudConvert пропускается', async () => {
  mode.cc = '402';
  const r1 = await convert.convertWithFallback('wordToPdf', job());
  assert.strictEqual(r1.via, 'ilovepdf');
  assert.strictEqual(read(r1), 'ILOVE-RESULT');
  const before = hits.cc;
  const r2 = await convert.convertWithFallback('wordToPdf', job());
  assert.strictEqual(r2.via, 'ilovepdf');
  assert.strictEqual(hits.cc, before, 'CloudConvert не должен опрашиваться во время паузы');
  const status = convert.providersStatus().find((p) => p.name === 'cloudconvert');
  assert.strictEqual(status.cooldownKind, 'exhausted');
});

test('исчерпаны оба - обработка на собственном сервере', async () => {
  mode.cc = '402'; mode.ilove = 'nocredits';
  const j = job();
  const r = await convert.convertWithFallback('wordToPdf', j);
  assert.strictEqual(r.via, 'local');
  assert.strictEqual(j.calls(), 1);
});

test('операция, которую iLovePDF не умеет (PDF -> Word), при исчерпанном CloudConvert идёт локально', async () => {
  mode.cc = '402';
  const j = job('a.pdf', '%PDF');
  const r = await convert.convertWithFallback('pdfToWord', j);
  assert.strictEqual(r.via, 'local');
  assert.strictEqual(hits.ilove, 0);
});

test('результат не прошёл проверку (accept) - следующий провайдер, затем локально', async () => {
  const j = job('a.pdf', '%PDF');
  const r = await convert.convertWithFallback('compressPdf', { ...j, accept: async () => false });
  assert.strictEqual(r.via, 'local');
});

test('отказ по файлу (422) не отключает провайдера', async () => {
  mode.cc = '422';
  const r = await convert.convertWithFallback('wordToPdf', job());
  assert.strictEqual(r.via, 'ilovepdf');
  assert.strictEqual(convert.providersStatus().find((p) => p.name === 'cloudconvert').cooldownUntil, null);
});

test('неверный ключ (401) - пауза и переход дальше', async () => {
  mode.ilove = '401'; mode.cc = '402';
  const r = await convert.convertWithFallback('wordToPdf', job());
  assert.strictEqual(r.via, 'local');
  assert.strictEqual(convert.providersStatus().find((p) => p.name === 'ilovepdf').cooldownKind, 'auth');
});

test('порядок провайдеров задаётся в CONVERT_PROVIDERS', async () => {
  process.env.CONVERT_PROVIDERS = 'ilovepdf,cloudconvert';
  const r = await convert.convertWithFallback('wordToPdf', job());
  assert.strictEqual(r.via, 'ilovepdf');
});

test('CONVERT_PROVIDERS=none - облако выключено', async () => {
  process.env.CONVERT_PROVIDERS = 'none';
  const r = await convert.convertWithFallback('wordToPdf', job());
  assert.strictEqual(r.via, 'local');
  assert.strictEqual(hits.cc + hits.ilove, 0);
});

test('слишком большой файл не уходит в облако', async () => {
  process.env.CONVERT_CLOUD_MAX_MB = '1';
  const r = await convert.convertWithFallback('wordToPdf', job('big.docx', Buffer.alloc(2 * 1024 * 1024)));
  delete process.env.CONVERT_CLOUD_MAX_MB;
  assert.strictEqual(r.via, 'local');
  assert.strictEqual(hits.cc + hits.ilove, 0);
});

test('markdown: front matter и нормализация', () => {
  const { normalizeMarkdown } = require('../src/services/convert/markdown');
  const out = normalizeMarkdown('\uFEFF# Заголовок  \r\n\r\n\r\n\r\nТекст\u200B', { sourceName: 'a "b".pdf', via: 'cloudconvert', frontMatter: true, now: new Date('2026-11-25T10:00:00Z') });
  assert.match(out, /^---\nsource: "a \\"b\\"\.pdf"\nconverted_with: cloudconvert\nconverted_at: 2026-11-25T10:00:00.000Z\n---\n\n# Заголовок\n\nТекст\n$/);
  assert.ok(!normalizeMarkdown('x', { sourceName: 'a', via: 'local', frontMatter: false }).startsWith('---'));
});
