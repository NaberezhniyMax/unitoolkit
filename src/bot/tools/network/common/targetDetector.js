const net = require('net');
const { URL } = require('url');
const { isDomain } = require('./hostInput');

// Двухбуквенные национальные зоны + самые частые общие. Нужны только для БОЛЬШЕЙ
// строгости при автоопределении "просто присланного" текста: без них любое слово через
// точку ("ok.thanks") выглядело бы как домен. Внутри инструментов (lenientTld) проверка мягче.
const COMMON_TLDS = new Set((
  'com net org info biz io dev app xyz online site tech store cloud shop blog club pro top '
  + 'edu gov mil int name mobi asia tel travel jobs museum aero coop page link live news '
  + 'ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by bz '
  + 'ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm '
  + 'fo fr ga gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in iq ir is it je '
  + 'jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc me mg mh mk ml mm mn mo '
  + 'mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw '
  + 'qa re ro ru rw sa sb sc sd se sg si sk sl sm sn so sr ss st su sv sx sy sz tc td tf tg th tj tk tl tm tn to '
  + 'tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw рф укр бел рус'
).split(' '));

const SUPPORTED_URL_PROTOCOLS = new Set(['http:', 'https:']);
const MAX_INPUT_LENGTH = 2048;

function getTld(host) {
  return host.slice(host.lastIndexOf('.') + 1).toLowerCase();
}

function stripBrackets(value) {
  return value.replace(/^\[|\]$/g, '');
}

function isAcceptableDomain(host, lenientTld) {
  if (!isDomain(host)) return false;
  if (lenientTld) return true;
  const tld = getTld(host);
  return tld.startsWith('xn--') || COMMON_TLDS.has(tld);
}

function describeUrlHost(hostname, lenientTld) {
  const bare = stripBrackets(hostname);
  if (net.isIP(bare) !== 0) return true;
  return isAcceptableDomain(bare, lenientTld);
}

/**
 * Хост из ссылки в том виде, как его ЗАПИСАЛ пользователь (до нормализации URL-парсером).
 * Это важно: WHATWG URL превращает "10" в IPv4 "0.0.0.10", из-за чего "10:30" (время)
 * или "127.1" выглядели бы как валидный адрес.
 */
function rawHostOf(candidate) {
  const withoutScheme = candidate.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const authority = withoutScheme.split(/[/?#]/)[0];
  const hostPort = authority.includes('@') ? authority.slice(authority.lastIndexOf('@') + 1) : authority;
  if (hostPort.startsWith('[')) return hostPort.slice(1, Math.max(hostPort.indexOf(']'), 1));
  return hostPort.replace(/:\d*$/, '');
}

/** Пробует разобрать строку как http(s)-ссылку. Возвращает URL или null. */
function tryParseUrl(candidate, lenientTld) {
  try {
    const url = new URL(candidate);
    if (!SUPPORTED_URL_PROTOCOLS.has(url.protocol)) return null;
    if (!describeUrlHost(rawHostOf(candidate), lenientTld)) return null;
    return url;
  } catch (err) {
    return null;
  }
}

/**
 * Определяет, что именно прислал пользователь: IP, домен или URL.
 *
 * Правила (важно для защиты от ложных срабатываний на обычный текст):
 *  - IP и домен распознаются только как ОДНО слово без пробелов;
 *  - "голый" example.com - это домен, а example.com/path, example.com:8080 и всё со
 *    схемой http(s):// - это URL; "1.2.3.4" - IP, а http://1.2.3.4/x - URL;
 *  - в многословном сообщении берётся единственная явная ссылка http(s):// (так приходят
 *    пересланные посты "Заголовок + ссылка");
 *  - всё остальное (почта, версии, имена файлов, обычные фразы) - null.
 *
 * @param {string} raw
 * @param {{ lenientTld?: boolean }} [options] - lenientTld: любые буквенные TLD (для ввода
 *   внутри инструмента, где пользователь явно ждёт хост); по умолчанию только известные зоны.
 * @returns {null | { type: 'ip'|'domain'|'url', value: string, host: string, ipVersion: 0|4|6 }}
 */
function detectTarget(raw, options = {}) {
  const { lenientTld = false } = options;
  let text = String(raw || '').trim();
  if (!text || text.length > MAX_INPUT_LENGTH) return null;

  // Ссылки часто копируют в угловых скобках: <https://example.com>
  text = text.replace(/^<(.+)>$/, '$1');

  if (/\s/.test(text)) {
    const links = text.match(/https?:\/\/[^\s<>"']+/gi) || [];
    if (links.length !== 1) return null;
    const cleaned = links[0].replace(/[.,;:!?)\]}]+$/, '');
    const url = tryParseUrl(cleaned, lenientTld);
    return url ? { type: 'url', value: url.href, host: stripBrackets(url.hostname), ipVersion: 0 } : null;
  }

  // Явная схема - это всегда URL (или не поддерживаемая нами схема - тогда null).
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const url = tryParseUrl(text, lenientTld);
    return url ? { type: 'url', value: text, host: stripBrackets(url.hostname), ipVersion: 0 } : null;
  }

  const bare = stripBrackets(text).toLowerCase();
  const version = net.isIP(bare);
  if (version !== 0) {
    return { type: 'ip', value: bare, host: bare, ipVersion: version };
  }

  const domainCandidate = text.toLowerCase();
  if (isAcceptableDomain(domainCandidate, lenientTld)) {
    return { type: 'domain', value: domainCandidate, host: domainCandidate, ipVersion: 0 };
  }

  // host/path, host?query, host#hash, host:port - ссылка без схемы
  if (/[/?#:]/.test(text) && !/@/.test(text.split(/[/?#]/)[0])) {
    const url = tryParseUrl(`https://${text}`, lenientTld);
    if (url) {
      return { type: 'url', value: text, host: stripBrackets(url.hostname), ipVersion: 0 };
    }
  }

  return null;
}

const TYPE_LABELS = {
  ip: { nominative: 'IP-адрес', accusative: 'IP-адрес', forTools: 'IP-адреса', example: '8.8.8.8' },
  domain: { nominative: 'домен', accusative: 'домен', forTools: 'домена', example: 'example.com' },
  url: { nominative: 'URL', accusative: 'URL', forTools: 'ссылки', example: 'https://example.com/page' },
};

/** "домен или URL" - для сообщений об ошибках. */
function describeAccepted(accepts) {
  return accepts.map((type) => TYPE_LABELS[type].nominative).join(' или ');
}

function describeExamples(accepts) {
  return accepts.map((type) => `\`${TYPE_LABELS[type].example}\``).join(', ');
}

/**
 * Проверяет текст на соответствие тому, что принимает инструмент.
 * @param {string} text
 * @param {{ accepts: Array<'ip'|'domain'|'url'>, keywords?: string[] }} targetInput
 * @returns {{ ok: true, target: object } | { ok: false, reason: 'mismatch'|'invalid', detected?: object }}
 */
function validateTargetInput(text, targetInput) {
  const trimmed = String(text || '').trim();

  if (targetInput.keywords && targetInput.keywords.includes(trimmed.toLowerCase())) {
    return { ok: true, target: { type: 'keyword', value: trimmed.toLowerCase(), host: trimmed.toLowerCase(), ipVersion: 0 } };
  }

  const detected = detectTarget(trimmed, { lenientTld: true });
  if (!detected) return { ok: false, reason: 'invalid' };
  if (!targetInput.accepts.includes(detected.type)) return { ok: false, reason: 'mismatch', detected };
  return { ok: true, target: detected };
}

module.exports = {
  TYPE_LABELS,
  detectTarget,
  describeAccepted,
  describeExamples,
  validateTargetInput,
};
