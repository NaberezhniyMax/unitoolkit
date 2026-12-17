const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { PDFDocument } = require('pdf-lib');

process.env.DB_PATH = path.join(os.tmpdir(), `extract-${process.pid}.db`);
const { extractPdfPages, parsePageRanges, indicesToRanges } = require('../src/bot/tools/documents/extractPages');
const { resetCooldowns } = require('../src/services/convert');
const { parseExtractCommand } = require('../src/bot/commands/pdfCommands');

async function makePdf(pages) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage([200 + i, 300]); // размер страницы - метка номера
  return Buffer.from(await doc.save());
}

/** Мини-имитация iLoveAPI: start -> upload -> process -> download -> delete. */
function fakeIlove({ wrongCount = false, fail = false } = {}) {
  const seen = { process: null };
  let source = null;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const url = req.url;
    const addr = `http://127.0.0.1:${server.address().port}`;
    if (fail) { res.writeHead(500); res.end('boom'); return; }
    if (url.startsWith('/v1/start/split')) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ server: addr, task: 't1', remaining_credits: 100 })); return; }
    if (url === '/v1/upload') {
      // содержимое multipart: достаём PDF по сигнатуре
      const start = body.indexOf(Buffer.from('%PDF'));
      source = body.subarray(start, body.lastIndexOf(Buffer.from('%%EOF')) + 6);
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ server_filename: 'srv.pdf' })); return;
    }
    if (url === '/v1/process') { seen.process = JSON.parse(body.toString()); res.setHeader('content-type', 'application/json'); res.end('{}'); return; }
    if (url.startsWith('/v1/download/')) {
      const src = await PDFDocument.load(source);
      const out = await PDFDocument.create();
      const ranges = seen.process.ranges.split(',').flatMap((r) => { const [a, b = a] = r.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i); });
      const take = wrongCount ? ranges.slice(0, 1) : ranges;
      (await out.copyPages(src, take)).forEach((p) => out.addPage(p));
      res.setHeader('content-type', 'application/pdf'); res.end(Buffer.from(await out.save())); return;
    }
    res.end('{}');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen })));
}

async function run(indices, mock) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ep-'));
  const input = path.join(dir, 'in.pdf');
  await fs.writeFile(input, await makePdf(6));
  const result = await extractPdfPages({ localPath: input, fileName: 'in.pdf', workDir: dir }, indices);
  const pages = (await PDFDocument.load(await fs.readFile(result.path))).getPages().map((p) => Math.round(p.getWidth()) - 200 + 1);
  return { ...result, pages };
}

test('диапазоны: разбор и компактная запись', () => {
  assert.deepEqual(parsePageRanges('1-3,5,8-9', 10), [0, 1, 2, 4, 7, 8]);
  assert.deepEqual(parsePageRanges('5, 2-3', 6), [1, 2, 4]);
  assert.deepEqual(parsePageRanges('9-12', 10), [8, 9]);
  assert.deepEqual(parsePageRanges('abc', 10), []);
  assert.equal(indicesToRanges([0, 1, 2, 4, 7, 8]), '1-3,5,8-9');
  assert.equal(indicesToRanges([4]), '5');
});

test('команда /extract: страницы и ошибки формата', () => {
  assert.equal(parseExtractCommand({ text: '/extract 1-3,5' }).ranges, '1-3,5');
  assert.equal(parseExtractCommand({ text: '/extract 1 - 3, 5' }).ranges, '1-3,5');
  assert.equal(parseExtractCommand({ caption: '/extract@tk_bot 7' }, 'tk_bot').ranges, '7');
  assert.equal(parseExtractCommand({ text: '/extract abc' }).ranges, null);
  assert.equal(parseExtractCommand({ text: '/extract' }).ranges, null);
  assert.equal(parseExtractCommand({ text: '/extractaudio' }), null);
  assert.equal(parseExtractCommand({ text: '/extract@other 1' }, 'tk_bot'), null);
});

test('через API: iLovePDF получает split ranges + merge_after и возвращает нужные страницы', async () => {
  const { server, seen } = await fakeIlove();
  process.env.ILOVEPDF_SECRET_KEY = 'k';
  process.env.ILOVEPDF_API_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.CONVERT_PROVIDERS = 'ilovepdf';
  resetCooldowns();
  const r = await run([0, 1, 2, 4]);
  server.close();
  assert.equal(r.via, 'ilovepdf');
  assert.equal(seen.process.split_mode, 'ranges');
  assert.equal(seen.process.ranges, '1-3,5');
  assert.equal(seen.process.merge_after, true);
  assert.deepEqual(r.pages, [1, 2, 3, 5]);
});

test('облако вернуло не то число страниц - сервер собирает PDF сам', async () => {
  const { server } = await fakeIlove({ wrongCount: true });
  process.env.ILOVEPDF_API_URL = `http://127.0.0.1:${server.address().port}`;
  resetCooldowns();
  const r = await run([1, 2, 5]);
  server.close();
  assert.equal(r.via, 'local');
  assert.deepEqual(r.pages, [2, 3, 6]);
});

test('облако недоступно (500) - запасной вариант на сервере', async () => {
  const { server } = await fakeIlove({ fail: true });
  process.env.ILOVEPDF_API_URL = `http://127.0.0.1:${server.address().port}`;
  resetCooldowns();
  const r = await run([0, 3]);
  server.close();
  assert.equal(r.via, 'local');
  assert.deepEqual(r.pages, [1, 4]);
});

test('ключ не задан - сразу локально', async () => {
  delete process.env.ILOVEPDF_SECRET_KEY;
  resetCooldowns();
  const r = await run([5]);
  assert.equal(r.via, 'local');
  assert.deepEqual(r.pages, [6]);
});
