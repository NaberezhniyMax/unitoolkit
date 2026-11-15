// Шифр Цезаря для латиницы и кириллицы (русский и украинский алфавиты).
// Сдвиг применяется внутри алфавита символа, регистр и прочие символы сохраняются.

const ALPHABETS = {
  latin: 'abcdefghijklmnopqrstuvwxyz',
  russian: 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя',
  ukrainian: 'абвгґдеєжзиіїйклмнопрстуфхцчшщьюя',
};

const MAX_BRUTE_FORCE_LENGTH = 100;

/** Какой кириллический алфавит использовать: украинский, если есть специфичные буквы. */
function detectCyrillicAlphabet(text) {
  return /[іїєґІЇЄҐ]/.test(text) ? ALPHABETS.ukrainian : ALPHABETS.russian;
}

function mod(n, m) {
  return ((n % m) + m) % m;
}

/** Сдвигает один текст на shift позиций (отрицательный сдвиг = расшифровка). */
function shiftText(text, shift, alphabets = null) {
  const cyr = detectCyrillicAlphabet(text);
  const sets = alphabets || [ALPHABETS.latin, cyr];

  return [...String(text)].map((ch) => {
    const lower = ch.toLowerCase();
    const isUpper = ch !== lower;
    for (const alphabet of sets) {
      const idx = alphabet.indexOf(lower);
      if (idx !== -1) {
        const out = alphabet[mod(idx + shift, alphabet.length)];
        return isUpper ? out.toUpperCase() : out;
      }
    }
    return ch;
  }).join('');
}

function encrypt(text, shift) {
  return shiftText(text, shift);
}

function decrypt(text, shift) {
  return shiftText(text, -shift);
}

/** Размер алфавита для подсказки: 26 для латиницы, 33 для кириллицы (если есть кириллица). */
function alphabetSizes(text) {
  const sizes = [];
  if (/[a-z]/i.test(text)) sizes.push(26);
  if (/[а-яёіїєґ]/i.test(text)) sizes.push(detectCyrillicAlphabet(text).length);
  return sizes.length ? sizes : [26];
}

/**
 * Перебор всех сдвигов. Возвращает массив { shift, text }. Максимальный сдвиг
 * определяется самым большим из алфавитов, встречающихся в тексте.
 */
function bruteForce(text) {
  const maxShift = Math.max(...alphabetSizes(text)) - 1;
  const results = [];
  for (let shift = 1; shift <= maxShift; shift += 1) {
    results.push({ shift, text: decrypt(text, shift) });
  }
  return results;
}

/**
 * Разбирает аргументы команд /caesar и /uncaesar: необязательный сдвиг в виде "+N" в начале,
 * дальше - текст. "+3 привет" -> { shift: 3, text: 'привет' }. Без "+N" shift = null.
 * Допустим и "+3, текст" (запятая после сдвига).
 */
function parseShiftArgs(raw) {
  const input = String(raw ?? '').trim();
  const match = input.match(/^\+(\d{1,3})(?:[\s,;:]+|$)([\s\S]*)$/);
  if (!match) return { shift: null, text: input };
  return { shift: Number(match[1]), text: match[2].trim() };
}

module.exports = {
  ALPHABETS,
  MAX_BRUTE_FORCE_LENGTH,
  encrypt,
  decrypt,
  bruteForce,
  parseShiftArgs,
  alphabetSizes,
};
