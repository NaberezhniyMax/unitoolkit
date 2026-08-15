const net = require('net');

const IANA_WHOIS_SERVER = 'whois.iana.org';
const QUERY_TIMEOUT_MS = 7000;

/**
 * Отправляет один WHOIS-запрос на конкретный сервер по протоколу WHOIS (RFC 3912, порт 43).
 * @param {string} server
 * @param {string} query
 * @returns {Promise<string>}
 */
function queryWhoisServer(server, query) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: server, port: 43 });
    let data = '';
    let settled = false;

    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(result);
    };

    socket.setTimeout(QUERY_TIMEOUT_MS, () => {
      finish(new Error(`Сервер ${server} не ответил вовремя.`));
    });

    socket.on('connect', () => {
      socket.write(`${query}\r\n`);
    });

    socket.on('data', (chunk) => {
      data += chunk.toString('utf8');
    });

    socket.on('end', () => finish(null, data));
    socket.on('close', () => finish(null, data));
    socket.on('error', (err) => finish(err));
  });
}

function extractReferralServer(text) {
  // Для доменов IANA отдаёт поле "whois:", а для IP-адресов и подсетей (запрос к
  // whois.iana.org отвечает информацией о RIR) — поле "refer:". Раньше учитывалось
  // только "whois:", из-за чего WHOIS для IP-адресов не находил реальный сервер
  // регистратора (ARIN/RIPE/APNIC/LACNIC/AFRINIC) и просто возвращал ответ IANA.
  const match = text.match(/whois:\s*([^\s]+)/i)
    || text.match(/ReferralServer:\s*whois:\/\/([^\s]+)/i)
    || text.match(/^refer:\s*([^\s]+)/im);
  return match ? match[1].trim() : null;
}

/**
 * Выполняет полный WHOIS-запрос для домена или IP-адреса: сначала спрашивает
 * whois.iana.org, какой сервер отвечает за нужную зону/блок адресов, затем при
 * необходимости повторяет запрос уже на найденном сервере реестра.
 * @param {string} query - домен или IP-адрес
 * @returns {Promise<{raw:string, server:string}>}
 */
async function lookupDomainWhois(domain) {
  const bootstrap = await queryWhoisServer(IANA_WHOIS_SERVER, domain);
  const referral = extractReferralServer(bootstrap);

  if (!referral || referral.toLowerCase() === IANA_WHOIS_SERVER) {
    return { raw: bootstrap, server: IANA_WHOIS_SERVER };
  }

  try {
    const full = await queryWhoisServer(referral, domain);
    // Некоторые реестры (например .com/.net у Verisign) отдают "thin"-ответ и просят
    // сходить к whois-серверу самого регистратора — второй уровень редиректа.
    const secondReferral = extractReferralServer(full);
    if (secondReferral && secondReferral.toLowerCase() !== referral.toLowerCase()) {
      try {
        const deeper = await queryWhoisServer(secondReferral, domain);
        return { raw: deeper, server: secondReferral };
      } catch (err) {
        return { raw: full, server: referral };
      }
    }
    return { raw: full, server: referral };
  } catch (err) {
    return { raw: bootstrap, server: IANA_WHOIS_SERVER };
  }
}

const FIELD_PATTERNS = {
  'Домен': /^Domain Name:\s*(.+)$/im,
  'Регистратор': /^(?:Sponsoring )?Registrar:\s*(.+)$/im,
  'Дата регистрации': /^(?:Creation Date|created|Registered on):\s*(.+)$/im,
  'Дата окончания': /^(?:Registry Expiry Date|Registrar Registration Expiration Date|paid-till|Expiration Date|Expiry Date|Registry Expiration Date):\s*(.+)$/im,
  'Дата обновления': /^(?:Updated Date|last-update|Last Modified):\s*(.+)$/im,
  'Владелец': /^(?:Registrant Organization|Registrant Name|org):\s*(.+)$/im,
  'Статус': /^(?:Domain Status|status):\s*(.+)$/im,
  // Поля из ответов RIR (ARIN/RIPE/APNIC и т.п.) для WHOIS по IP-адресам и подсетям.
  'Диапазон': /^(?:NetRange|inetnum):\s*(.+)$/im,
  'CIDR': /^CIDR:\s*(.+)$/im,
  'Название сети': /^(?:NetName|netname):\s*(.+)$/im,
  'Организация': /^(?:Organization|OrgName|org-name|descr):\s*(.+)$/im,
  'Страна': /^(?:Country|country):\s*(.+)$/im,
};

/**
 * Пытается вытащить структурированные поля из "толстого" WHOIS-ответа.
 * Формат ответа сильно различается между реестрами, поэтому часть полей может отсутствовать.
 * @param {string} raw
 * @returns {object}
 */
function parseWhoisFields(raw) {
  const result = {};
  Object.entries(FIELD_PATTERNS).forEach(([label, pattern]) => {
    const match = raw.match(pattern);
    if (match) result[label] = match[1].trim();
  });
  return result;
}

module.exports = { lookupDomainWhois, parseWhoisFields };
