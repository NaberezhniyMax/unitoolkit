process.env.DB_PATH = require('os').tmpdir() + '/t4.db';
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const resolved = require.resolve(require('path').join(__dirname, '..', 'src/web/toolRunners.js'));
const calls = [];
require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: new Proxy({
  runTool: async ({ uploads, outDir }) => {
    calls.push(uploads[0].name);
    if (uploads[0].name === 'bad.txt') return { files: [], texts: [], error: 'сломан' };
    const f = path.join(outDir, 'result.md'); fs.writeFileSync(f, uploads[0].name);
    return { files: [{ name: 'result.md', path: f, size: 3 }], texts: [{ text: 'ok', plain: true }], error: null };
  },
}, { get: (t, k) => (k in t ? t[k] : () => {}) }) };
const { runBatch } = require(require('path').join(__dirname, '..', 'src/web/tasks.js'));
(async () => {
  const out = path.join(require('os').tmpdir(), 't4out');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const ups = [{ name: 'a.txt' }, { name: 'bad.txt' }, { name: 'a.txt' }];
  let r = await runBatch({ toolId: 'x', user: { id: 1 }, params: {} }, ups, out, () => false);
  console.log(r.files.map((f) => f.name), r.texts.map((t) => t.text), calls);
  assert.deepEqual(r.files.map((f) => f.name), ['result.md', 'result (2).md']);
  assert.ok(r.texts.some((t) => /Не обработано файлов: 1 из 3/.test(t.text)));
  r = await runBatch({ toolId: 'x', user: { id: 1 }, params: {} }, [{ name: 'bad.txt' }, { name: 'bad.txt' }], out, () => false);
  assert.match(r.error, /Не удалось обработать ни один файл/);
  r = await runBatch({ toolId: 'x', user: { id: 1 }, params: {} }, ups, out, () => true);
  assert.equal(r.error, 'Инструмент не вернул результат.');
  console.log('batch OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
