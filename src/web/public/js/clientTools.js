/* Инструменты, которые считаются прямо в браузере: быстро, без сервера и без загрузки файлов.
   compute* возвращают { fields: [{ label, value }], primary?: string, error?: string }. */

/* ------------------------------------------------------------------ MD5 (в SubtleCrypto его нет) */

function md5(input) {
  const bytes = new TextEncoder().encode(input);
  const K = new Uint32Array(64).map((_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32));
  const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];

  const length = bytes.length;
  const padded = new Uint8Array(((length + 8) >> 6 << 6) + 64);
  padded.set(bytes);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, (length * 8) >>> 0, true);
  view.setUint32(padded.length - 4, Math.floor((length * 8) / 2 ** 32), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < padded.length; offset += 64) {
    const M = new Uint32Array(16).map((_, i) => view.getUint32(offset + i * 4, true));
    let A = a0; let B = b0; let C = c0; let D = d0;
    for (let i = 0; i < 64; i += 1) {
      let F; let g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + ((F << S[i]) | (F >>> (32 - S[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }

  const out = new DataView(new ArrayBuffer(16));
  [a0, b0, c0, d0].forEach((v, i) => out.setUint32(i * 4, v, true));
  return [...new Uint8Array(out.buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function digest(algorithm, text) {
  const buffer = await crypto.subtle.digest(algorithm, new TextEncoder().encode(text));
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function computeHash({ text }) {
  if (!text) return { fields: [] };
  const [sha1, sha256, sha512] = await Promise.all([digest('SHA-1', text), digest('SHA-256', text), digest('SHA-512', text)]);
  return { fields: [{ label: 'MD5', value: md5(text) }, { label: 'SHA-1', value: sha1 }, { label: 'SHA-256', value: sha256 }, { label: 'SHA-512', value: sha512 }], primary: sha256 };
}

/* ------------------------------------------------------------------ UUID / пароли */

export function newUuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function computeUuid({ count = 1 } = {}) {
  const list = Array.from({ length: count }, newUuid);
  return { fields: list.map((value, i) => ({ label: count > 1 ? `UUID v4 №${i + 1}` : 'UUID v4', value })), primary: list.join('\n') };
}

/** Равномерный случайный индекс без смещения (rejection sampling). */
function randomIndex(max) {
  const limit = Math.floor(2 ** 32 / max) * max;
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return buf[0] % max;
}

export function computePassword({ params }) {
  const length = Math.min(64, Math.max(8, Number(params.length) || 16));
  const classes = [{ chars: 'abcdefghijkmnopqrstuvwxyz', on: true }, { chars: 'ABCDEFGHJKLMNPQRSTUVWXYZ', on: params.upper }, { chars: '23456789', on: params.digits }, { chars: '!@#$%^&*()-_=+[]{};:,.?', on: params.symbols }]
    .filter((c) => c.on);
  const all = classes.map((c) => c.chars).join('');

  // Минимум по одному символу из каждого выбранного класса, остальное - из общего набора.
  const chars = classes.map((c) => c.chars[randomIndex(c.chars.length)]);
  while (chars.length < length) chars.push(all[randomIndex(all.length)]);
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomIndex(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  const password = chars.join('');
  const entropy = Math.round(length * Math.log2(all.length));
  return { fields: [{ label: 'Пароль', value: password }, { label: 'Оценка стойкости', value: `~${entropy} бит` }], primary: password };
}

/* ------------------------------------------------------------------ Base64 */

export function computeBase64({ text, params }) {
  if (!text) return { fields: [] };
  try {
    if (params.mode === 'decode') {
      const clean = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
      const binary = atob(clean.padEnd(Math.ceil(clean.length / 4) * 4, '='));
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      const value = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { fields: [{ label: 'Текст', value }], primary: value };
    }
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    bytes.forEach((b) => { binary += String.fromCharCode(b); });
    const value = btoa(binary);
    return { fields: [{ label: 'Base64', value }], primary: value };
  } catch (err) {
    return { error: 'Не удалось раскодировать: это не корректный Base64 или не текст UTF-8.' };
  }
}

/* ------------------------------------------------------------------ Шифр Цезаря (та же логика, что в боте) */

const ALPHABETS = {
  latin: 'abcdefghijklmnopqrstuvwxyz',
  russian: 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя',
  ukrainian: 'абвгґдеєжзиіїйклмнопрстуфхцчшщьюя',
};
const cyrillicFor = (text) => (/[іїєґІЇЄҐ]/.test(text) ? ALPHABETS.ukrainian : ALPHABETS.russian);
const mod = (n, m) => ((n % m) + m) % m;

function shiftText(text, shift) {
  const sets = [ALPHABETS.latin, cyrillicFor(text)];
  return [...text].map((ch) => {
    const lower = ch.toLowerCase();
    const upper = ch !== lower;
    for (const alphabet of sets) {
      const idx = alphabet.indexOf(lower);
      if (idx !== -1) {
        const out = alphabet[mod(idx + shift, alphabet.length)];
        return upper ? out.toUpperCase() : out;
      }
    }
    return ch;
  }).join('');
}

export function computeCaesar({ text, params }) {
  if (!text) return { fields: [] };
  const shift = Number.isFinite(Number(params.shift)) ? Number(params.shift) : 3;
  if (params.mode === 'brute') {
    const source = text.slice(0, 100);
    const hasLatin = /[a-z]/i.test(source);
    const hasCyr = /[а-яёіїєґ]/i.test(source);
    const max = Math.max(hasLatin ? 26 : 0, hasCyr ? cyrillicFor(source).length : 0, 26) - 1;
    const fields = Array.from({ length: max }, (_, i) => ({ label: `Сдвиг +${i + 1}`, value: shiftText(source, -(i + 1)) }));
    return { fields, primary: fields.map((f) => `${f.label}: ${f.value}`).join('\n'), note: text.length > 100 ? 'Перебор выполнен по первым 100 символам.' : '' };
  }
  const value = shiftText(text, params.mode === 'decrypt' ? -shift : shift);
  return { fields: [{ label: params.mode === 'decrypt' ? `Расшифровано (сдвиг +${shift})` : `Зашифровано (сдвиг +${shift})`, value }], primary: value };
}

/* ------------------------------------------------------------------ JWT */

function decodeBase64Url(part) {
  const clean = part.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(clean.padEnd(Math.ceil(clean.length / 4) * 4, '='));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

export function computeJwt({ text }) {
  const token = text.trim().replace(/^Bearer\s+/i, '');
  if (!token) return { fields: [] };
  const parts = token.split('.');
  if (parts.length !== 3) return { error: 'JWT должен состоять из трёх частей, разделённых точками.' };

  try {
    const header = JSON.parse(decodeBase64Url(parts[0]));
    const payload = JSON.parse(decodeBase64Url(parts[1]));
    const fields = [
      { label: 'Заголовок', value: JSON.stringify(header, null, 2) },
      { label: 'Содержимое', value: JSON.stringify(payload, null, 2) },
    ];
    const fmt = (sec) => new Date(sec * 1000).toLocaleString('ru-RU');
    const nowSec = Date.now() / 1000;
    ['iat', 'nbf', 'exp'].forEach((key) => {
      if (typeof payload[key] === 'number') fields.push({ label: { iat: 'Выдан (iat)', nbf: 'Действует с (nbf)', exp: 'Истекает (exp)' }[key], value: fmt(payload[key]) });
    });
    if (typeof payload.exp === 'number') fields.push({ label: 'Статус', value: payload.exp < nowSec ? '⛔ Срок действия истёк' : '✅ Срок действия не истёк' });
    return { fields, primary: JSON.stringify(payload, null, 2), note: 'Подпись не проверяется - только расшифровка содержимого.' };
  } catch (err) {
    return { error: 'Не удалось разобрать токен: части не являются корректным Base64URL/JSON.' };
  }
}

/* ------------------------------------------------------------------ время Unix */

export function computeTimestamp({ text }) {
  const input = text.trim();
  const fmtAll = (date) => [
    { label: 'UTC (ISO)', value: date.toISOString() },
    { label: 'Местное время', value: date.toLocaleString('ru-RU', { dateStyle: 'full', timeStyle: 'medium' }) },
    { label: 'Unix (секунды)', value: String(Math.floor(date.getTime() / 1000)) },
    { label: 'Unix (миллисекунды)', value: String(date.getTime()) },
  ];

  if (!input) {
    const date = new Date();
    return { fields: fmtAll(date), primary: String(Math.floor(date.getTime() / 1000)), note: 'Сейчас. Введите Unix-время или дату, чтобы преобразовать.' };
  }

  if (/^-?\d+(\.\d+)?$/.test(input)) {
    const n = Number(input);
    const ms = Math.abs(n) >= 1e11 ? n : n * 1000; // 13 цифр - миллисекунды, 10 - секунды
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return { error: 'Число вне допустимого диапазона дат.' };
    return { fields: fmtAll(date), primary: date.toISOString() };
  }

  const parsed = new Date(input);
  if (Number.isNaN(parsed.getTime())) return { error: 'Не удалось распознать дату. Примеры: 2026-11-15 12:30, 15 Nov 2026, 1763210000.' };
  return { fields: fmtAll(parsed), primary: String(Math.floor(parsed.getTime() / 1000)) };
}

/* ------------------------------------------------------------------ текст */

export const computeUpper = ({ text }) => (text ? { fields: [{ label: 'Результат', value: text.toUpperCase() }], primary: text.toUpperCase() } : { fields: [] });
export const computeLower = ({ text }) => (text ? { fields: [{ label: 'Результат', value: text.toLowerCase() }], primary: text.toLowerCase() } : { fields: [] });

export function computeWordCount({ text }) {
  if (!text) return { fields: [] };
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const chars = [...text].length;
  const noSpaces = [...text.replace(/\s+/g, '')].length;
  const lines = text.split('\n').length;
  return {
    fields: [{ label: 'Слов', value: String(words) }, { label: 'Символов', value: String(chars) }, { label: 'Символов без пробелов', value: String(noSpaces) }, { label: 'Строк', value: String(lines) }],
    primary: `Слов: ${words}, символов: ${chars}`,
  };
}

/** Реестр: toolId -> { compute, auto } (auto - пересчитывать при вводе/смене параметров). */
export const CLIENT_TOOLS = {
  hash: { compute: computeHash },
  uuid: { compute: computeUuid, generator: true },
  b64: { compute: computeBase64 },
  pwgen: { compute: computePassword, generator: true },
  ts: { compute: computeTimestamp, allowEmpty: true },
  caesar: { compute: computeCaesar },
  jwt: { compute: computeJwt },
  tupper: { compute: computeUpper },
  tlower: { compute: computeLower },
  twc: { compute: computeWordCount },
};

export const _test = { md5, shiftText };
