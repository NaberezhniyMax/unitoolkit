const net = require('net');

// Достаточно простой, но надёжной проверки формата домена: буквы/цифры/дефисы,
// минимум одна точка, TLD от 2 символов. Строгий RFC-парсинг тут избыточен —
// цель только отличить "похоже на домен" от мусора, а не валидировать DNS-зону.
// TLD: буквы (в т.ч. кириллица для .рф и т.п.) либо punycode-форма (xn--p1ai).
const DOMAIN_PATTERN = /^(?:[a-zA-Zа-яА-ЯёЁ0-9]([a-zA-Zа-яА-ЯёЁ0-9-]{0,61}[a-zA-Zа-яА-ЯёЁ0-9])?\.)+(?:[a-zA-Zа-яА-ЯёЁ]{2,}|xn--[a-zA-Z0-9-]{2,})$/;

/**
 * Убирает протокол и путь из введённого пользователем текста, оставляя голый хост.
 * @param {string} text
 * @returns {string}
 */
function cleanHost(text) {
  return String(text || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/^www\./i, '');
}

/**
 * Определяет тип введённой строки: IP-адрес (4 или 6 версии) или домен.
 * Возвращает 0, если это ни то ни другое.
 * @param {string} host
 * @returns {0|4|6}
 */
function ipVersion(host) {
  return net.isIP(host);
}

function isIp(host) {
  return ipVersion(host) !== 0;
}

function isDomain(host) {
  return DOMAIN_PATTERN.test(host);
}

/**
 * Классифицирует введённый хост для инструментов, которые должны одинаково
 * принимать и IP-адрес, и домен (Whois, DNS Lookup и т.п.).
 * @param {string} rawText
 * @returns {{ host: string, kind: 'ip'|'domain'|null, ipVersion: 0|4|6 }}
 */
function classifyHost(rawText) {
  const host = cleanHost(rawText).toLowerCase();
  const version = ipVersion(host);

  if (version !== 0) {
    return { host, kind: 'ip', ipVersion: version };
  }

  if (isDomain(host)) {
    return { host, kind: 'domain', ipVersion: 0 };
  }

  return { host, kind: null, ipVersion: 0 };
}

module.exports = { cleanHost, isIp, isDomain, classifyHost };
