// Общие хелперы форматирования для админ-панели и уведомлений (HTML-режим Telegram).

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Часовой пояс отображения дат. Сервер может стоять в другом поясе, поэтому время
// форматируется в явно заданной зоне (по умолчанию Киев), а не по часам сервера.
// Меняется переменной BOT_TIMEZONE в .env (например, Europe/Warsaw).
const DEFAULT_TIMEZONE = 'Europe/Kyiv';

function resolveTimeZone() {
  const tz = process.env.BOT_TIMEZONE || DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('ru-RU', { timeZone: tz });
    return tz;
  } catch (err) {
    return DEFAULT_TIMEZONE;
  }
}

let formatterCache = null;
function getFormatter() {
  const tz = resolveTimeZone();
  if (!formatterCache || formatterCache.tz !== tz) {
    formatterCache = {
      tz,
      formatter: new Intl.DateTimeFormat('ru-RU', {
        timeZone: tz,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
    };
  }
  return formatterCache.formatter;
}

/** "12.11.2026 21:40" в часовом поясе бота (см. BOT_TIMEZONE). */
function formatDateTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';

  const parts = Object.fromEntries(getFormatter().formatToParts(d).map((p) => [p.type, p.value]));
  return `${parts.day}.${parts.month}.${parts.year} ${parts.hour}:${parts.minute}`;
}

/** 1234567 -> "1 234 567" (обычные пробелы, чтобы не ломать вёрстку). */
function formatNumber(value) {
  return String(Math.round(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** Обрезает текст до max символов, добавляя многоточие. */
function truncate(value, max) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

module.exports = { escapeHtml, formatDateTime, formatNumber, truncate };
