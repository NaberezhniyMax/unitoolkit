// Сценарий (текст) <-> модель чата. Синтаксис описан в ТЗ, п. 3.1:
//   --- Сегодня            разделитель даты
//   < Привет              входящее        > Уже выхожу 12:41   исходящее (время в конце - необязательно)
//   > [reply:1] Ответ     теги: [reply:N] [photo] [voice м:сс] [sticker эмодзи] [fwd:Имя] [edited]
//   строка без префикса   продолжение предыдущего сообщения
//   \> и \<               экранирование в начале строки
// Парсер - чистая функция: текущее время и «случайность» для автовремени передаются снаружи.

const KNOWN_TAGS = new Set(['reply', 'photo', 'voice', 'sticker', 'fwd', 'edited']);
const TIME_AT_END = /(?:^|\s)([01]?\d|2[0-3]):([0-5]\d)$/;
const TAG = /^\[([a-zA-Z]+)(?::([^\]]*)|[ \t]+([^\]]*))?\]\s*/;
const DURATION = /^\d{1,2}:[0-5]\d$/;

const pad = (n) => String(n).padStart(2, '0');
const toMinutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const fromMinutes = (total) => { const t = ((total % 1440) + 1440) % 1440; return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`; };

/** Простой детерминированный генератор (mulberry32): автовремя воспроизводимо в тестах. */
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {string} source
 * @param {{ maxMessages?: number, maxText?: number, chatType?: 'private'|'group', now?: Date, random?: () => number }} [options]
 * @returns {{ messages: object[], errors: { line: number, code: string, message: string }[] }}
 */
function parseScript(source, options = {}) {
  const { maxMessages = Infinity, maxText = Infinity, chatType = 'private', now = new Date(), random = Math.random } = options;
  const errors = [];
  const messages = [];
  const err = (line, code, message) => errors.push({ line, code, message });

  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  let current = null; // сообщение, к которому дописываются строки без префикса
  let counted = 0; // номер сообщения без учёта дат: на него ссылается [reply:N]

  lines.forEach((rawLine, index) => {
    const lineNo = index + 1;
    const line = rawLine.replace(/\s+$/, '');
    if (!line.trim()) return;

    // Экранирование: "\>" и "\<" в начале строки - обычный текст.
    const escaped = /^\\([<>])/.exec(line);
    const isDate = !escaped && /^---(\s|$)/.test(line);
    const isOut = !escaped && line.startsWith('>');
    const isIn = !escaped && line.startsWith('<');

    if (!isDate && !isOut && !isIn) {
      const text = escaped ? line.slice(1) : line;
      if (!current || current.type === 'date') { err(lineNo, 'orphan_line', 'Строка без префикса «>» или «<» не к чему дописывать.'); return; }
      current.text = current.text ? `${current.text}\n${text}` : text;
      current.lastLine = lineNo;
      return;
    }

    if (isDate) {
      const text = line.slice(3).trim();
      if (!text) { err(lineNo, 'empty_date', 'У разделителя даты нет текста.'); return; }
      current = { type: 'date', text, line: lineNo };
      messages.push(current);
      return;
    }

    let body = line.slice(1).replace(/^\s/, '');
    const message = { type: 'text', out: isOut, text: '', line: lineNo };

    // Теги в начале текста: [reply:2] [photo] [voice 0:14] ...
    let tag = TAG.exec(body);
    while (tag) {
      const name = tag[1].toLowerCase();
      const arg = (tag[2] ?? tag[3] ?? '').trim();
      if (!KNOWN_TAGS.has(name)) { err(lineNo, 'unknown_tag', `Неизвестный тег [${tag[1]}].`); }
      else if (name === 'reply') {
        const n = Number(arg);
        if (!Number.isInteger(n) || n < 1) err(lineNo, 'bad_reply', 'Тег [reply:N] требует номер сообщения, например [reply:1].');
        else message.replyNumber = n;
      } else if (name === 'photo') message.type = 'photo';
      else if (name === 'voice') {
        if (arg && !DURATION.test(arg)) err(lineNo, 'bad_voice', 'Длительность голосового - м:сс, например [voice 0:14].');
        message.type = 'voice';
        message.duration = DURATION.test(arg) ? arg : '0:05';
      } else if (name === 'sticker') {
        if (!arg) err(lineNo, 'bad_sticker', 'Стикеру нужен эмодзи: [sticker 😂].');
        message.type = 'sticker';
        message.emoji = arg || '🙂';
      } else if (name === 'fwd') {
        if (!arg) err(lineNo, 'bad_fwd', 'Тегу [fwd:Имя] нужно имя.');
        else message.fwd = arg.slice(0, 40);
      } else if (name === 'edited') message.edited = true;
      body = body.slice(tag[0].length);
      tag = TAG.exec(body);
    }

    // Время в конце строки.
    const time = TIME_AT_END.exec(body);
    if (time) {
      message.time = `${pad(Number(time[1]))}:${time[2]}`;
      body = body.slice(0, time.index).replace(/\s+$/, '');
    }

    // Группа: "< Имя: текст" (в личном чате двоеточие - часть текста).
    if (chatType === 'group' && isIn) {
      const author = /^([^:\n]{1,40}):\s+([\s\S]*)$/.exec(body);
      if (author) { message.author = author[1].trim(); body = author[2]; }
    }

    message.text = body;
    if (message.type === 'text' && !message.text.trim()) { err(lineNo, 'empty_message', 'Пустое сообщение.'); }
    counted += 1;
    message.number = counted;
    if (message.replyNumber !== undefined && message.replyNumber >= counted) {
      err(lineNo, 'reply_missing', `Сообщения ${message.replyNumber} ещё нет: ответить можно на одно из предыдущих.`);
    }
    current = message;
    messages.push(message);
  });

  if (!messages.some((m) => m.type !== 'date')) {
    errors.unshift({ line: 0, code: 'empty', message: 'Сценарий пуст: добавьте хотя бы одно сообщение.' });
  }
  if (counted > maxMessages) err(0, 'too_many', `Сообщений ${counted}, а лимит - ${maxMessages}.`);
  messages.forEach((m) => {
    if (m.type !== 'date' && m.text.length > maxText) err(m.line, 'too_long', `Текст сообщения длиннее ${maxText} символов.`);
  });

  if (errors.length) return { messages: [], errors };

  // Идентификаторы и ссылки reply: N-е не-датовое сообщение -> его id.
  const byNumber = new Map();
  messages.forEach((m, i) => {
    m.id = i + 1;
    if (m.number) byNumber.set(m.number, m.id);
  });
  messages.forEach((m) => {
    if (m.replyNumber !== undefined) { m.replyTo = byNumber.get(m.replyNumber); delete m.replyNumber; }
    delete m.number;
    delete m.lastLine;
  });

  assignTimes(messages, now, random);
  messages.forEach((m) => { delete m.line; });
  return { messages, errors: [] };
}

/**
 * Автовремя: первое сообщение - текущее время минус число сообщений в минутах, дальше каждое позже предыдущего
 * на 1-2 минуты (строго по возрастанию). Заданное явно время сохраняется; следующие авто-значения идут от него.
 */
function assignTimes(messages, now, random) {
  const real = messages.filter((m) => m.type !== 'date');
  let cursor = null;
  real.forEach((m, i) => {
    if (m.time) { cursor = toMinutes(m.time); return; }
    if (cursor === null) cursor = now.getHours() * 60 + now.getMinutes() - real.length;
    else cursor += 1 + (random() < 0.4 ? 1 : 0);
    m.time = fromMinutes(cursor);
    if (i === 0) cursor = toMinutes(m.time);
  });
}

/** Модель -> текст сценария (кнопка «Скопировать сценарий»). Время пишется всегда: сценарий воспроизводится один в один. */
function serializeScript(messages) {
  const numberById = new Map();
  let n = 0;
  messages.forEach((m) => { if (m.type !== 'date') { n += 1; numberById.set(m.id, n); } });

  const escapeLine = (l) => (/^(---|[<>])/.test(l) ? `\\${l}` : l);
  const out = [];
  messages.forEach((m) => {
    if (m.type === 'date') { out.push(`--- ${m.text}`); return; }
    const tags = [];
    if (m.replyTo && numberById.has(m.replyTo)) tags.push(`[reply:${numberById.get(m.replyTo)}]`);
    if (m.fwd) tags.push(`[fwd:${m.fwd}]`);
    if (m.type === 'photo') tags.push('[photo]');
    if (m.type === 'voice') tags.push(`[voice ${m.duration || '0:05'}]`);
    if (m.type === 'sticker') tags.push(`[sticker ${m.emoji || '🙂'}]`);
    if (m.edited) tags.push('[edited]');

    const [first = '', ...rest] = String(m.text || '').split('\n');
    const head = [tags.join(' '), m.author ? `${m.author}: ${first}` : first].filter(Boolean).join(' ');
    out.push(`${m.out ? '>' : '<'} ${head}${m.time ? ` ${m.time}` : ''}`.replace(/\s+$/, ''));
    rest.forEach((l) => out.push(escapeLine(l)));
  });
  return `${out.join('\n')}\n`;
}

module.exports = { parseScript, serializeScript, seededRandom, KNOWN_TAGS };
