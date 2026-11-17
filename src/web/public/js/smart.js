/* Умное поле на главной: по содержимому (ссылка TikTok / YouTube, IP, JWT, время Unix, число и т.д.)
   предлагает подходящие инструменты. Всё считается в браузере, текст никуда не отправляется. */

const TIKTOK = /^(?:www\.|vt\.|vm\.|m\.)?tiktok\.com$/i;
const INSTAGRAM_PATH = /^\/(?:[\w.]+\/)?(?:reels?|p|tv)\/[\w-]+/i;
const YOUTUBE = /^(?:www\.|m\.|music\.)?youtube\.com$|^youtu\.be$/i;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
const IPV6 = /^[0-9a-f:]+:[0-9a-f:]*$/i;
const JWT = /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/;
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i;

/** Разбирает строку как адрес сайта: "https://x.com/a", "x.com/a", "x.com". Иначе null. */
export function parseUrl(raw) {
  const text = String(raw || '').trim();
  if (!text || /\s/.test(text) || text.length > 2000) return null;
  const hasScheme = /^https?:\/\//i.test(text);
  if (!hasScheme && !/^[\w-]+(\.[\w-]+)+(?:[/?#:]|$)/.test(text)) return null;
  try {
    const url = new URL(hasScheme ? text : `https://${text}`);
    if (!HOST.test(url.hostname) && !IPV4.test(url.hostname)) return null;
    return { url, hasScheme, host: url.hostname.toLowerCase(), href: hasScheme ? text : `https://${text}` };
  } catch (err) {
    return null;
  }
}

function looksLikeBase64(text) {
  if (text.length < 12 || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return false;
  try {
    const decoded = atob(text);
    // осмысленный результат: почти все символы печатные
    const printable = [...decoded].filter((ch) => (ch >= ' ' && ch <= '~') || ch === '\n' || ch === '\t').length;
    return printable / decoded.length > 0.9;
  } catch (err) {
    return false;
  }
}

const S = (toolId, why, prefill = {}, primary = false) => ({ toolId, why, prefill, primary });

/**
 * @returns {{ kind: string, label: string, suggestions: Array<{toolId: string, why: string, prefill: object, primary: boolean}> }}
 */
export function detect(input) {
  const text = String(input || '').trim();
  if (!text) return { kind: 'empty', label: '', suggestions: [] };

  // --- JWT (до ссылок: три группы через точки похожи на адрес сайта)
  if (JWT.test(text)) return { kind: 'jwt', label: 'Токен JWT', suggestions: [S('jwt', 'Расшифровать содержимое', { text }, true), S('hash', 'Посчитать хеш', { text })] };

  // --- ссылки
  const link = parseUrl(text);
  if (link) {
    const { url, host, href } = link;
    if (TIKTOK.test(host)) {
      return { kind: 'tiktok', label: 'Ссылка TikTok', suggestions: [S('dltt', 'Скачать видео без водяного знака', { url: href }, true), S('qr', 'QR-код со ссылкой', { text: href })] };
    }
    if (/(^|\.)instagram\.com$/.test(host) && INSTAGRAM_PATH.test(url.pathname)) {
      return { kind: 'instagram', label: 'Ссылка Instagram', suggestions: [S('dlyt', 'Скачать Reels или видео', { url: href }, true), S('qr', 'QR-код со ссылкой', { text: href })] };
    }
    if (YOUTUBE.test(host)) {
      const isMusic = host === 'music.youtube.com';
      const list = [S('dlyt', isMusic ? 'Скачать музыку (MP3)' : 'Скачать видео', { url: href, params: { mode: isMusic ? 'audio' : 'video' } }, true)];
      if (!isMusic && !/\/shorts\//.test(url.pathname)) list.push(S('dlyt', 'Скачать только музыку (MP3)', { url: href, params: { mode: 'audio' } }));
      list.push(S('qr', 'QR-код со ссылкой', { text: href }));
      return { kind: 'youtube', label: 'Ссылка YouTube', suggestions: list };
    }
    if (IPV4.test(host)) return ipSuggestions(host);
    const bare = !link.hasScheme && !url.pathname.replace('/', '') && !url.search;
    return {
      kind: 'url',
      label: bare ? 'Адрес сайта' : 'Ссылка',
      suggestions: [
        S('url', 'Разобрать ссылку по частям', { url: href }, !bare),
        S('ssl', 'Проверить SSL-сертификат', { url: host }, bare),
        S('qr', 'Сделать QR-код', { text: href }),
        S('short', 'Сократить ссылку', { url: href }),
        S('dns', 'DNS-записи домена', { url: host }),
        S('whois', 'Кому принадлежит домен', { url: host }),
        S('hdr', 'HTTP-заголовки', { url: href }),
        S('ping', 'Проверить доступность', { url: host }),
      ],
    };
  }

  // --- IP
  if (IPV4.test(text) || (IPV6.test(text) && text.includes(':') && text.length >= 3 && text.length <= 45)) return ipSuggestions(text);

  // --- число: время Unix / штрихкод
  // 10 цифр - секунды, 13 цифр с 1 или 2 в начале - миллисекунды (штрихкоды EAN-13 обычно начинаются иначе)
  if (/^\d{10}$/.test(text) || /^[12]\d{12}$/.test(text)) {
    return { kind: 'timestamp', label: 'Похоже на время Unix', suggestions: [S('ts', 'Перевести в дату и время', { text }, true), S('bar', 'Создать штрихкод', { text }), S('qr', 'Сделать QR-код', { text })] };
  }
  if (/^\d{8,13}$/.test(text)) {
    return { kind: 'digits', label: 'Число', suggestions: [S('bar', 'Создать штрихкод', { text }, true), S('qr', 'Сделать QR-код', { text }), S('ts', 'Как время Unix', { text })] };
  }

  // --- Base64
  if (looksLikeBase64(text)) {
    return { kind: 'base64', label: 'Похоже на Base64', suggestions: [S('b64', 'Раскодировать', { text, params: { mode: 'decode' } }, true), S('b64', 'Закодировать ещё раз', { text, params: { mode: 'encode' } }), S('hash', 'Посчитать хеш', { text })] };
  }

  // --- обычный текст
  const short = text.length <= 24 && !text.includes('\n');
  const list = [
    S('b64', 'Закодировать в Base64', { text, params: { mode: 'encode' } }, true),
    S('hash', 'Хеши MD5 / SHA', { text }),
    S('qr', 'Сделать QR-код', { text }),
    S('tupper', 'ВЕРХНИЙ РЕГИСТР', { text }),
    S('tlower', 'нижний регистр', { text }),
    S('twc', 'Посчитать слова и символы', { text }, text.length > 60),
    S('caesar', 'Зашифровать шифром Цезаря', { text }),
  ];
  if (short) list.push(S('tascii', 'Нарисовать ASCII-артом', { text }));
  // длинный текст: сначала подсчёт, он полезнее остального
  if (text.length > 60) list.unshift(list.splice(5, 1)[0]);
  return { kind: 'text', label: text.length > 60 ? 'Длинный текст' : 'Текст', suggestions: list.map((s, i) => ({ ...s, primary: i === 0 })) };
}

function ipSuggestions(ip) {
  return {
    kind: 'ip',
    label: 'IP-адрес',
    suggestions: [
      S('ip', 'Информация об IP', { text: ip }, true),
      S('geo', 'Где находится (геолокация)', { text: ip }),
      S('ping', 'Проверить доступность', { url: ip }),
      S('port', 'Проверить порты', { url: ip }),
      S('whois', 'Кому принадлежит', { url: ip }),
    ],
  };
}
