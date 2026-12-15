const fs = require('fs');
const path = require('path');

// Строки лежат в web/public/fakechat/i18n/{uk,ru,en}.json: их читают и сервер (текст на картинке), и Mini App (подписи).
// Для отсутствующих ключей запасной язык - русский.
const DIR = path.join(__dirname, '../../web/public/fakechat/i18n');
const LANGS = ['uk', 'ru', 'en'];
const cache = {};

function load(lang) {
  if (!cache[lang]) cache[lang] = JSON.parse(fs.readFileSync(path.join(DIR, `${lang}.json`), 'utf8'));
  return cache[lang];
}

const normalizeLang = (lang) => (LANGS.includes(String(lang || '').slice(0, 2).toLowerCase()) ? String(lang).slice(0, 2).toLowerCase() : 'ru');

/** Форма слова по числу: у русского и украинского три формы (1 / 2-4 / 5+), у английского две. */
function plural(lang, n, forms) {
  const abs = Math.abs(Math.trunc(n));
  if (lang === 'en') return abs === 1 ? forms[0] : forms[1];
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
  return forms[2];
}

/** Строка картинки: img('uk', 'placeholder'). Ключи через точку: 'status.online'. */
function img(lang, key) {
  const get = (l) => key.split('.').reduce((o, k) => (o ? o[k] : undefined), load(l).img);
  return get(normalizeLang(lang)) ?? get('ru');
}

/** Текст статуса собеседника под ником: { mode, value, time }. */
function statusText(lang, status = {}) {
  const l = normalizeLang(lang);
  const mode = status.mode || 'online';
  if (mode === 'online' || mode === 'recently' || mode === 'longAgo') return img(l, `status.${mode}`);
  if (mode === 'at') return img(l, 'status.at').replace('{t}', /^\d{1,2}:\d{2}$/.test(status.time || '') ? status.time : '12:00');
  const unitKey = { minutesAgo: 'minutes', hoursAgo: 'hours', daysAgo: 'days' }[mode];
  if (!unitKey) return img(l, 'status.online');
  const n = Math.max(1, Math.min(999, Math.round(Number(status.value) || 1)));
  return img(l, `status.${mode}`).replace('{n}', String(n)).replace('{u}', plural(l, n, img(l, `units.${unitKey}`)));
}

module.exports = { LANGS, normalizeLang, plural, img, statusText };
