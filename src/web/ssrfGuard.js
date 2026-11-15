const dns = require('dns').promises;
const net = require('net');

// Сетевые инструменты (HTTP-запрос, сканер портов, заголовки...) выполняются СЕРВЕРОМ бота.
// Без защиты любой пользователь мог бы направить их на внутренние адреса самого сервера
// (localhost, облачные метаданные 169.254.169.254, внутреннюю сеть) - классическая SSRF.

function isPrivateIPv4(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127) // CGNAT
    || (a === 169 && b === 254) // link-local, облачные метаданные
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0)
    || (a === 198 && (b === 18 || b === 19))
    || a >= 224; // multicast, reserved
}

function isPrivateIPv6(ip) {
  const v = ip.toLowerCase();
  if (v === '::' || v === '::1') return true;
  if (v.startsWith('fc') || v.startsWith('fd')) return true; // unique local
  if (v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb')) return true; // link-local
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIPv4(mapped[1]);
  return false;
}

function isPrivateAddress(ip) {
  const kind = net.isIP(ip);
  if (kind === 4) return isPrivateIPv4(ip);
  if (kind === 6) return isPrivateIPv6(ip);
  return true;
}

/** Достаёт хост из "example.com", "https://example.com:8080/x" или "1.2.3.4". */
function extractHost(input) {
  const value = String(input || '').trim();
  if (!value) return '';
  if (net.isIP(value)) return value; // голый IPv6 не разбирается как часть URL
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`);
    return url.hostname.replace(/^\[|\]$/g, '');
  } catch (err) {
    return '';
  }
}

/**
 * Бросает Error с понятным текстом, если хост указывает на внутренний адрес.
 * Резолвит DNS и проверяет ВСЕ полученные адреса.
 */
async function assertPublicTarget(input) {
  const host = extractHost(input);
  if (!host) return;

  const refuse = () => { throw new Error('Адреса из внутренней сети и localhost недоступны.'); };

  if (net.isIP(host)) {
    if (isPrivateAddress(host)) refuse();
    return;
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) refuse();

  try {
    const addresses = await dns.lookup(host, { all: true });
    if (addresses.some((a) => isPrivateAddress(a.address))) refuse();
  } catch (err) {
    if (err.message.startsWith('Адреса')) throw err;
    // Домен не резолвится - пусть инструмент сам сообщит об этом привычным сообщением.
  }
}

module.exports = { assertPublicTarget, isPrivateAddress, extractHost };
