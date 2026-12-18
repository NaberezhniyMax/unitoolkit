const test = require('node:test');
const assert = require('node:assert/strict');
const { useTempDb } = require('./dbHelpers');

useTempDb('vt');
process.env.VIRUSTOTAL_API_KEY = 'test-key';
process.env.VIRUSTOTAL_CODEINSIGHT_PER_USER = '2';
const vt = require('../src/services/virustotal');

function mockFetch(handler) {
  const original = global.fetch;
  global.fetch = async (url, init) => handler(String(url), init);
  return () => { global.fetch = original; };
}
const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('Code Insight: код уходит в Base64, ответ декодируется', async () => {
  let sent;
  const restore = mockFetch((url, init) => { sent = JSON.parse(init.body); return json(200, { data: Buffer.from('Создаёт запись автозапуска').toString('base64') }); });
  try {
    const res = await vt.analyseCode(7, 'int main(){}', 'disassembled');
    assert.equal(Buffer.from(sent.data.code, 'base64').toString(), 'int main(){}');
    assert.equal(sent.data.code_type, 'disassembled');
    assert.equal(res.text, 'Создаёт запись автозапуска');
  } finally { restore(); }
});

test('Code Insight: суточный лимит на пользователя, неудачный запрос лимит не тратит', async () => {
  const user = 8;
  let restore = mockFetch(() => json(500, {}));
  await assert.rejects(() => vt.analyseCode(user, 'x'), vt.VtError);
  await assert.rejects(() => vt.analyseCode(user, 'x'), vt.VtError);
  restore();
  restore = mockFetch(() => json(200, { data: Buffer.from('ok').toString('base64') }));
  try {
    await vt.analyseCode(user, 'a');
    await vt.analyseCode(user, 'b');
    await assert.rejects(() => vt.analyseCode(user, 'c'), /в сутки/);
  } finally { restore(); }
});

test('проверка ссылки: готовый свежий отчёт используется без повторной отправки', async () => {
  const calls = [];
  const restore = mockFetch((url, init) => {
    calls.push(`${init.method || 'GET'} ${url.replace('https://www.virustotal.com/api/v3', '').slice(0, 8)}`);
    return json(200, { data: { id: 'a'.repeat(64), attributes: { last_analysis_date: Math.floor(Date.now() / 1000), last_analysis_stats: { malicious: 2, harmless: 60 }, last_analysis_results: { X: { engine_name: 'X', category: 'malicious', result: 'phishing' } } } } });
  });
  try {
    const r = await vt.scanUrl('https://example.com/');
    assert.equal(r.stats.malicious, 2);
    assert.equal(r.flagged[0].result, 'phishing');
    assert.equal(calls.length, 1);
  } finally { restore(); }
});
