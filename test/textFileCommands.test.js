process.env.DB_PATH = require('os').tmpdir() + '/t5.db';
const assert = require('assert');
const { registerTextFileCommands } = require(require('path').join(__dirname, '..', 'src/bot/commands/textFileCommands.js'));
let mw; registerTextFileCommands({ use: (fn) => { mw = fn; } });
const files = { f1: 'первая строка\n', f2: '---\nsource: "Контекст.txt"\nconverted_with: cloudconvert\nconverted_at: 2026-12-13T17:08:19.870Z\n---\n\n# Заголовок\nтекст' };
global.fetch = async (url) => ({ ok: true, arrayBuffer: async () => Buffer.from(files[String(url).split('/').pop()]) });
function mk(message, session = {}) {
  const out = { replies: [], docs: [], nextCalled: false };
  const ctx = { message, session, from: { id: 1 }, botInfo: { username: 'tk_bot' },
    telegram: { getFileLink: async (id) => `http://x/${id}` },
    reply: async (t) => out.replies.push(t), replyWithDocument: async (d, e) => out.docs.push({ name: d.filename, text: d.source.toString('utf8'), caption: e?.caption }) };
  return { ctx, out };
}
const run = async (ctx, out) => { await mw(ctx, async () => { out.nextCalled = true; }); return out; };
const doc = (id, name) => ({ document: { file_id: id, file_name: name, file_size: 100, mime_type: 'text/plain' } });
(async () => {
  let { ctx, out } = mk({ text: '/txt hello world' }); await run(ctx, out);
  assert.deepEqual(out.docs.map((d) => [d.name, d.text]), [['hello world.txt', 'hello world\n']]);

  ({ ctx, out } = mk({ text: '/tomd # Title\nbody' })); await run(ctx, out);
  assert.deepEqual(out.docs.map((d) => [d.name, d.text]), [['Title.md', '# Title\nbody\n']]);

  ({ ctx, out } = mk({ text: '/txt', reply_to_message: { text: 'Из реплая' } })); await run(ctx, out);
  assert.equal(out.docs[0].text, 'Из реплая\n');

  ({ ctx, out } = mk({ text: '/txt join добавка', reply_to_message: doc('f1', 'notes.txt') })); await run(ctx, out);
  assert.deepEqual(out.docs.map((d) => [d.name, d.text]), [['notes.txt', 'первая строка\nдобавка\n']]);

  ({ ctx, out } = mk({ caption: '/tomd join новый абзац', ...doc('f2', 'ctx.md') })); await run(ctx, out);
  assert.equal(out.docs[0].name, 'ctx.md');
  assert.equal(out.docs[0].text, '# Заголовок\nтекст\n\nновый абзац\n', 'водяной знак вырезан');

  // join без текста: ждём следующее сообщение
  const session = {};
  ({ ctx, out } = mk({ text: '/txt join', reply_to_message: doc('f1', 'notes.txt') }, session)); await run(ctx, out);
  assert.ok(session.textJoin && out.replies.length === 1 && !out.docs.length);
  const next = mk({ text: 'текст следующим сообщением' }, session); await run(next.ctx, next.out);
  assert.equal(next.out.docs[0].text, 'первая строка\nтекст следующим сообщением\n');
  assert.equal(session.textJoin, null);

  // команда отменяет ожидание
  const s2 = { textJoin: { command: 'txt', file: { fileId: 'f1', fileName: 'a.txt', fileSize: 1, kind: 'document' }, savedAt: Date.now() } };
  ({ ctx, out } = mk({ text: '/start' }, s2)); await run(ctx, out);
  assert.equal(s2.textJoin, null); assert.ok(out.nextCalled);

  // join к pdf - отказ
  ({ ctx, out } = mk({ text: '/txt join x', reply_to_message: doc('f1', 'a.pdf') })); await run(ctx, out);
  assert.match(out.replies[0], /\.txt или \.md/);

  // /tomd с pdf без join - прежняя конвертация (next)
  ({ ctx, out } = mk({ caption: '/tomd', ...doc('f1', 'a.pdf') })); await run(ctx, out);
  assert.ok(out.nextCalled && !out.docs.length);
  // /tomd без файла и текста - тоже next
  ({ ctx, out } = mk({ text: '/tomd' })); await run(ctx, out); assert.ok(out.nextCalled);
  // обычный текст
  ({ ctx, out } = mk({ text: 'привет' })); await run(ctx, out); assert.ok(out.nextCalled);
  // чужая команда с @
  ({ ctx, out } = mk({ text: '/txt@other_bot hi' })); await run(ctx, out); assert.ok(out.nextCalled && !out.docs.length);
  console.log('text commands OK'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
