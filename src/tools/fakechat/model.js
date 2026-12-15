const { LANGS, normalizeLang } = require('./i18n');

// Проверка и нормализация модели чата на сервере: клиенту не доверяем ни длины, ни числа, ни цвета.
// Возвращает новую «чистую» модель (лишние поля отброшены) либо бросает ValidationError с понятным текстом.

class ValidationError extends Error {}

const HEX = /^#[0-9a-fA-F]{6}$/;
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const DURATION = /^\d{1,2}:[0-5]\d$/;
const STATUS_MODES = ['online', 'recently', 'at', 'minutesAgo', 'hoursAgo', 'daysAgo', 'longAgo'];
const MESSAGE_TYPES = ['text', 'photo', 'voice', 'sticker', 'date'];
const MOBILE_LABELS = ['5G', 'LTE', '4G', '3G'];
const WALLPAPER_ID = /^(preset-[1-9]|wp_[A-Za-z0-9_-]{6,40})$/;

const DEFAULT_BUBBLES = { outFrom: '#3E8B3A', outTo: '#7CA640', in: '#2B2638', inAlpha: 0.9 };

// Управляющие символы убираем, переводы строк сохраняем; невидимые символы нулевой ширины и bidi-переопределения тоже.
const cleanText = (value, max) => String(value ?? '')
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '')
  .replace(/[ \t]+$/gm, '')
  .trim()
  .slice(0, max);

const oneLine = (value, max) => cleanText(value, max).replace(/\s*\n\s*/g, ' ');
const clampInt = (value, min, max, fallback) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const bool = (value, fallback = false) => (typeof value === 'boolean' ? value : fallback);
const hex = (value, fallback) => (HEX.test(String(value)) ? String(value).toUpperCase() : fallback);
const time = (value) => {
  const m = TIME.exec(String(value ?? ''));
  return m ? `${String(Number(m[1])).padStart(2, '0')}:${m[2]}` : null;
};

function normalizeStatus(raw = {}) {
  const mode = STATUS_MODES.includes(raw.mode) ? raw.mode : 'online';
  return { mode, value: clampInt(raw.value, 1, 999, 5), time: time(raw.time) || '12:00' };
}

function normalizeAvatar(raw = {}) {
  if (raw.type === 'photo') return { type: 'photo', hasPhoto: true, color: hex(raw.color, '#7B6CF6') };
  return { type: 'letter', letter: oneLine(raw.letter, 2) || '', color: hex(raw.color, '#7B6CF6') };
}

/**
 * @param {object} raw - модель от клиента
 * @param {{ maxMessages: number, maxText: number }} limits
 */
function normalizeModel(raw, limits) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ValidationError('Некорректные данные чата.');

  const rawMessages = Array.isArray(raw.messages) ? raw.messages : [];
  const real = rawMessages.filter((m) => m && m.type !== 'date');
  if (!real.length) throw new ValidationError('Добавьте хотя бы одно сообщение.');
  if (real.length > limits.maxMessages) throw new ValidationError(`Сообщений ${real.length}, а лимит - ${limits.maxMessages}.`);
  if (rawMessages.length > limits.maxMessages + 40) throw new ValidationError('Слишком много элементов в чате.');

  const lang = normalizeLang(raw.lang);
  const contactNick = oneLine(raw.contact?.nick, 40) || 'Контакт';
  const ids = new Set();
  const messages = rawMessages.map((m, index) => {
    if (!m || typeof m !== 'object') throw new ValidationError(`Сообщение ${index + 1}: некорректные данные.`);
    const type = MESSAGE_TYPES.includes(m.type) ? m.type : 'text';
    let id = clampInt(m.id, 1, 1e9, index + 1);
    while (ids.has(id)) id += 1;
    ids.add(id);

    if (type === 'date') {
      const text = oneLine(m.text, 40);
      if (!text) throw new ValidationError(`Сообщение ${index + 1}: у даты нет текста.`);
      return { id, type, text };
    }

    const out = {
      id, type, out: bool(m.out), text: type === 'sticker' || type === 'voice' ? '' : cleanText(m.text, limits.maxText),
      time: time(m.time) || null, status: m.status === 'sent' ? 'sent' : 'read', edited: bool(m.edited),
    };
    if (type === 'text' && !out.text) throw new ValidationError(`Сообщение ${index + 1}: пустой текст.`);
    if (type === 'sticker') out.emoji = oneLine(m.emoji, 8) || '🙂';
    if (type === 'voice') out.duration = DURATION.test(String(m.duration)) ? String(m.duration) : '0:05';
    if (m.replyTo !== undefined && m.replyTo !== null) out.replyTo = clampInt(m.replyTo, 1, 1e9, 0) || undefined;
    return out;
  });

  // reply: только на более раннее существующее сообщение.
  const position = new Map(messages.map((m, i) => [m.id, i]));
  messages.forEach((m, i) => {
    if (m.replyTo === undefined) return;
    const target = position.get(m.replyTo);
    if (target === undefined || target >= i || messages[target].type === 'date') delete m.replyTo;
  });

  const phoneRaw = raw.phone || {};
  const bubbles = raw.bubbles || {};
  const wallpaperId = String(raw.wallpaper?.id || 'preset-1');

  return {
    ui: 'ios',
    lang,
    chatType: 'private',
    me: { nick: oneLine(raw.me?.nick, 40) || 'Я' },
    contact: {
      nick: contactNick,
      status: normalizeStatus(raw.contact?.status),
      avatar: normalizeAvatar(raw.contact?.avatar),
    },
    phone: {
      enabled: bool(phoneRaw.enabled, true),
      time: time(phoneRaw.time) || '12:00',
      silent: bool(phoneRaw.silent),
      signal: clampInt(phoneRaw.signal, 0, 4, 4),
      network: ['wifi', 'mobile', 'none'].includes(phoneRaw.network) ? phoneRaw.network : 'wifi',
      wifiBars: clampInt(phoneRaw.wifiBars, 1, 3, 3),
      mobile: MOBILE_LABELS.includes(phoneRaw.mobile) ? phoneRaw.mobile : '5G',
      battery: clampInt(phoneRaw.battery, 0, 100, 85),
      charging: bool(phoneRaw.charging),
      lowPower: bool(phoneRaw.lowPower),
    },
    wallpaper: { id: WALLPAPER_ID.test(wallpaperId) ? wallpaperId : 'preset-1' },
    bubbles: {
      outFrom: hex(bubbles.outFrom, DEFAULT_BUBBLES.outFrom),
      outTo: hex(bubbles.outTo, DEFAULT_BUBBLES.outTo),
      in: hex(bubbles.in, DEFAULT_BUBBLES.in),
      inAlpha: Math.min(1, Math.max(0.2, Number.isFinite(Number(bubbles.inAlpha)) ? Number(bubbles.inAlpha) : DEFAULT_BUBBLES.inAlpha)),
    },
    options: {
      inputBar: bool(raw.options?.inputBar, true),
      output: raw.options?.output === 'phone' ? 'phone' : 'fit',
    },
    messages,
  };
}

module.exports = { normalizeModel, ValidationError, cleanText, DEFAULT_BUBBLES, LANGS };
