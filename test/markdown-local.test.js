const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { htmlToMarkdown, localToMarkdown } = require('../src/services/convert/markdown');

test('HTML -> Markdown: заголовки, списки, ссылки, выделение', () => {
  const md = htmlToMarkdown('<h1>Тема</h1><p>Текст <b>важный</b> и <a href="https://a.b">ссылка</a></p><ul><li>один</li><li>два</li></ul><script>x()</script>');
  assert.match(md, /# Тема/);
  assert.match(md, /\*\*важный\*\*/);
  assert.match(md, /\[ссылка\]\(https:\/\/a\.b\)/);
  assert.match(md, /- один/);
  assert.ok(!md.includes('x()'));
});

test('локальная конвертация txt/md/html и отказ для неизвестного формата', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-'));
  const write = (name, body) => { const p = path.join(dir, name); fs.writeFileSync(p, body); return p; };
  const txt = await localToMarkdown(write('a.txt', 'Привет'), 'a.txt', dir);
  assert.strictEqual(fs.readFileSync(txt, 'utf8'), 'Привет');
  const html = await localToMarkdown(write('a.html', '<h2>Раздел</h2>'), 'a.html', dir);
  assert.match(fs.readFileSync(html, 'utf8'), /## Раздел/);
  await assert.rejects(() => localToMarkdown(write('a.xyz', 'x'), 'a.xyz', dir), /не поддерживается/);
});
