const test = require('node:test');
const assert = require('node:assert/strict');
const { wrapText, placeMeta, groupFlags, lineStats } = require('../src/tools/fakechat/layout');
const { normalizeModel, ValidationError } = require('../src/tools/fakechat/model');
const { plural } = require('../src/tools/fakechat/i18n');

// Моноширинный «измеритель»: каждый символ шириной 10.
const measure = (s) => Array.from(s).length * 10;

test('короткий текст - одна строка', () => assert.deepEqual(wrapText(measure, 'привет мир', 200), ['привет мир']));
test('перенос по словам', () => assert.deepEqual(wrapText(measure, 'aaa bbb ccc ddd', 70), ['aaa bbb', 'ccc ddd']));
test('пробелы на границе не попадают в начало строки', () => assert.deepEqual(wrapText(measure, 'aaaaaaa bbb', 70), ['aaaaaaa', 'bbb']));
test('длинное слово переносится по символам', () => assert.deepEqual(wrapText(measure, 'abcdefghij', 40), ['abcd', 'efgh', 'ij']));
test('длинное слово в середине текста', () => assert.deepEqual(wrapText(measure, 'hi abcdefghij yo', 40), ['hi', 'abcd', 'efgh', 'ij', 'yo']));
test('явные переводы строк и пустой абзац', () => assert.deepEqual(wrapText(measure, 'a\n\nb', 100), ['a', '', 'b']));
test('эмодзи (ZWJ-последовательность) не разрывается', () => {
  const family = '👨‍👩‍👧';
  const lines = wrapText((s) => (s.includes(family) ? 20 * (s.split(family).length - 1) + 10 * Array.from(s.replace(new RegExp(family, 'g'), '')).length : measure(s)), `${family}${family}${family}`, 40);
  assert.deepEqual(lines, [`${family}${family}`, family]);
});
test('смешанный текст с эмодзи и кириллицей', () => assert.deepEqual(wrapText(measure, 'ок 😂 ну всё', 60), ['ок 😂', 'ну всё']));
test('минимальная ширина: одна буква на строку', () => assert.deepEqual(wrapText(measure, 'abc', 10), ['a', 'b', 'c']));
test('пустая строка даёт одну пустую', () => assert.deepEqual(wrapText(measure, '', 100), ['']));

test('время встаёт в последнюю строку, если помещается', () => {
  const r = placeMeta({ textWidest: 100, lastLine: 60, metaWidth: 40, maxContentWidth: 200 });
  assert.equal(r.inline, true);
  assert.equal(r.width, 108 + 0 > 100 ? 108 : 100);
});
test('время переносится на новую строку, если не помещается', () => {
  const r = placeMeta({ textWidest: 190, lastLine: 180, metaWidth: 40, maxContentWidth: 200 });
  assert.equal(r.inline, false);
  assert.equal(r.width, 190);
});
test('lineStats', () => assert.deepEqual(lineStats(measure, ['aa', 'aaaa']), { widest: 40, last: 40 }));

test('серии сообщений и хвосты', () => {
  const flags = groupFlags([{ out: false }, { out: false }, { out: true }, { type: 'date' }, { out: true }]);
  assert.deepEqual(flags.map((f) => [f.first, f.last]), [[true, false], [false, true], [true, true], [true, true], [true, true]]);
});
test('склонение: 1, 2, 5, 11, 21', () => {
  const f = ['минуту', 'минуты', 'минут'];
  assert.deepEqual([1, 2, 5, 11, 21, 22, 25].map((n) => plural('ru', n, f)), ['минуту', 'минуты', 'минут', 'минут', 'минуту', 'минуты', 'минут']);
  assert.equal(plural('en', 1, ['minute', 'minutes']), 'minute');
  assert.equal(plural('en', 21, ['minute', 'minutes']), 'minutes');
});

const limits = { maxMessages: 5, maxText: 20 };
test('модель: пустой чат отклоняется', () => assert.throws(() => normalizeModel({ messages: [] }, limits), ValidationError));
test('модель: лимит сообщений проверяется на сервере', () => {
  const messages = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, type: 'text', text: 'a' }));
  assert.throws(() => normalizeModel({ messages }, limits), /лимит/);
});
test('модель: текст обрезается по лимиту, управляющие символы удаляются', () => {
  const m = normalizeModel({ messages: [{ type: 'text', text: `a\u0000b\u202E${'x'.repeat(50)}` }] }, limits);
  assert.equal(m.messages[0].text.length, 20);
  assert.ok(!/[\u0000\u202E]/.test(m.messages[0].text));
});
test('модель: чужие цвета и обои заменяются безопасными', () => {
  const m = normalizeModel({ messages: [{ type: 'text', text: 'a' }], bubbles: { outFrom: 'url(x)', inAlpha: 7 }, wallpaper: { id: '../../etc/passwd' } }, limits);
  assert.equal(m.bubbles.outFrom, '#3E8B3A');
  assert.equal(m.bubbles.inAlpha, 1);
  assert.equal(m.wallpaper.id, 'preset-1');
});
test('модель: reply только на более раннее сообщение', () => {
  const m = normalizeModel({ messages: [{ id: 1, type: 'text', text: 'a', replyTo: 2 }, { id: 2, type: 'text', text: 'b', replyTo: 1 }] }, limits);
  assert.equal(m.messages[0].replyTo, undefined);
  assert.equal(m.messages[1].replyTo, 1);
});
test('модель: числа телефонного режима ограничиваются', () => {
  const m = normalizeModel({ messages: [{ type: 'text', text: 'a' }], phone: { battery: 900, signal: -3, time: '99:99' } }, limits);
  assert.deepEqual([m.phone.battery, m.phone.signal, m.phone.time], [100, 0, '12:00']);
});
