const test = require('node:test');
const assert = require('node:assert/strict');
const { parseScript, serializeScript, seededRandom } = require('../src/tools/fakechat/scriptParser');

const NOW = new Date(2026, 11, 14, 12, 0);
const parse = (src, opts = {}) => parseScript(src, { now: NOW, random: seededRandom(1), ...opts });
const codes = (r) => r.errors.map((e) => e.code);

test('пустой сценарий и только пробелы - ошибка empty на строке 0', () => {
  assert.deepEqual(codes(parse('')), ['empty']);
  assert.deepEqual(codes(parse('  \n \n')), ['empty']);
  assert.equal(parse('').errors[0].line, 0);
});

test('только разделитель даты - всё равно пусто', () => assert.deepEqual(codes(parse('--- Сегодня')), ['empty']));

test('входящее и исходящее', () => {
  const { messages } = parse('< Привет\n> Здарова');
  assert.equal(messages.length, 2);
  assert.equal(messages[0].out, false);
  assert.equal(messages[1].out, true);
  assert.equal(messages[0].text, 'Привет');
});

test('разделитель даты и идентификаторы', () => {
  const { messages } = parse('--- Сегодня\n< Привет');
  assert.equal(messages[0].type, 'date');
  assert.equal(messages[0].text, 'Сегодня');
  assert.deepEqual(messages.map((m) => m.id), [1, 2]);
});

test('время в конце строки', () => {
  const { messages } = parse('> Уже выхожу 12:41');
  assert.equal(messages[0].time, '12:41');
  assert.equal(messages[0].text, 'Уже выхожу');
});

test('однозначный час нормализуется', () => assert.equal(parse('> ок 9:05').messages[0].time, '09:05'));

test('невалидное время остаётся текстом', () => {
  const m = parse('> встреча в 25:99').messages[0];
  assert.equal(m.text, 'встреча в 25:99');
});

test('время внутри текста не трогается', () => assert.equal(parse('> в 12:40 увидимся, ок').messages[0].text, 'в 12:40 увидимся, ок'));

test('[reply:N] ссылается на N-е сообщение без учёта дат', () => {
  const { messages } = parse('--- Сегодня\n< Привет, ты где?\n> Уже выхожу 12:41\n> [reply:1] Буду через 5 минут');
  assert.equal(messages[3].replyTo, messages[1].id);
  assert.equal(messages[3].text, 'Буду через 5 минут');
});

test('ответ на несуществующее сообщение', () => {
  const r = parse('< Привет\n> [reply:5] ок');
  assert.deepEqual(codes(r), ['reply_missing']);
  assert.equal(r.errors[0].line, 2);
});

test('ответ на само себя запрещён', () => assert.deepEqual(codes(parse('< Привет\n> [reply:2] ок')), ['reply_missing']));

test('[reply] без номера', () => assert.deepEqual(codes(parse('< a\n> [reply:x] ок')), ['bad_reply']));

test('тег photo с подписью', () => {
  const m = parse('< [photo] Смотри что нашел').messages[0];
  assert.equal(m.type, 'photo');
  assert.equal(m.text, 'Смотри что нашел');
});

test('тег voice с длительностью', () => {
  const m = parse('< [voice 0:14]').messages[0];
  assert.equal(m.type, 'voice');
  assert.equal(m.duration, '0:14');
});

test('voice с кривой длительностью', () => assert.deepEqual(codes(parse('< [voice 99]')), ['bad_voice']));

test('стикер с эмодзи', () => {
  const m = parse('> [sticker 😂]').messages[0];
  assert.equal(m.type, 'sticker');
  assert.equal(m.emoji, '😂');
});

test('стикер без эмодзи', () => assert.deepEqual(codes(parse('> [sticker]')), ['bad_sticker']));

test('fwd и edited вместе', () => {
  const m = parse('< [fwd:Анна] [edited] Привет всем').messages[0];
  assert.equal(m.fwd, 'Анна');
  assert.equal(m.edited, true);
  assert.equal(m.text, 'Привет всем');
});

test('неизвестный тег', () => {
  const r = parse('> [shout] Привет');
  assert.deepEqual(codes(r), ['unknown_tag']);
  assert.match(r.errors[0].message, /shout/);
});

test('многострочное сообщение', () => {
  const m = parse('< Первая строка\nвторая строка\nтретья').messages[0];
  assert.equal(m.text, 'Первая строка\nвторая строка\nтретья');
});

test('строка без префикса в начале сценария', () => assert.deepEqual(codes(parse('просто текст')), ['empty', 'orphan_line']));

test('продолжение после даты невозможно', () => assert.ok(codes(parse('--- Сегодня\nтекст\n< ок')).includes('orphan_line')));

test('экранирование > и < в начале строки', () => {
  const m = parse('< цитата:\n\\> это текст\n\\< и это').messages[0];
  assert.equal(m.text, 'цитата:\n> это текст\n< и это');
});

test('экранированная первая строка не становится сообщением', () => assert.deepEqual(codes(parse('\\> привет')), ['empty', 'orphan_line']));

test('пустые строки между сообщениями игнорируются', () => assert.equal(parse('< a\n\n\n> b').messages.length, 2));

test('кириллица, эмодзи и смешанный текст', () => assert.equal(parse('> Привіт 👋 world — «ок»').messages[0].text, 'Привіт 👋 world — «ок»'));

test('CRLF', () => assert.equal(parse('< a\r\n> b\r\n').messages.length, 2));

test('автовремя: первое = сейчас минус число сообщений, дальше строго по возрастанию', () => {
  const { messages } = parse('< 1\n> 2\n< 3\n> 4');
  const times = messages.map((m) => m.time);
  assert.equal(times[0], '11:56');
  const minutes = times.map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
  for (let i = 1; i < minutes.length; i += 1) {
    const d = minutes[i] - minutes[i - 1];
    assert.ok(d >= 1 && d <= 2, `шаг ${d}`);
  }
});

test('автовремя продолжается от заданного вручную', () => {
  const { messages } = parse('< a\n> b 15:30\n< c');
  assert.equal(messages[1].time, '15:30');
  assert.ok(['15:31', '15:32'].includes(messages[2].time));
});

test('автовремя переходит через полночь', () => {
  const { messages } = parse('< a\n> b', { now: new Date(2026, 11, 14, 0, 1) });
  assert.equal(messages[0].time, '23:59');
});

test('лимит сообщений', () => {
  const r = parse('< a\n< b\n< c', { maxMessages: 2 });
  assert.deepEqual(codes(r), ['too_many']);
});

test('лимит длины текста указывает строку', () => {
  const r = parse(`< ok\n> ${'x'.repeat(30)}`, { maxText: 10 });
  assert.deepEqual(codes(r), ['too_long']);
  assert.equal(r.errors[0].line, 2);
});

test('несколько ошибок сразу, с номерами строк', () => {
  const r = parse('> [foo] a\n> [reply:9] b\n---');
  assert.deepEqual(r.errors.map((e) => [e.line, e.code]), [[1, 'unknown_tag'], [2, 'reply_missing'], [3, 'empty_date']]);
});

test('группа: "Имя: текст" только в group-чате', () => {
  assert.equal(parse('< Саша: привет', { chatType: 'group' }).messages[0].author, 'Саша');
  assert.equal(parse('< Саша: привет').messages[0].author, undefined);
});

test('serialize -> parse возвращает ту же переписку', () => {
  const src = '--- Сегодня\n< Привет 12:40\n> [reply:1] Ответ 12:41\nвторая строка\n< [voice 0:14] 12:42\n> [sticker 😂] 12:43\n< [fwd:Аня] [edited] Эй 12:44\n';
  const first = parse(src);
  assert.deepEqual(first.errors, []);
  const text = serializeScript(first.messages);
  const second = parse(text);
  assert.deepEqual(second.errors, []);
  assert.deepEqual(second.messages, first.messages);
});

test('serialize экранирует строки продолжения, начинающиеся с > < ---', () => {
  const { messages } = parse('< цитата\n\\> цитата 2\n\\--- линия');
  const text = serializeScript(messages);
  assert.match(text, /\n\\> цитата 2/);
  assert.deepEqual(parse(text).messages[0].text, messages[0].text);
});
