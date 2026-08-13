const fs = require('fs/promises');
const { URL } = require('url');
const { Markup } = require('telegraf');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { normalizeUrl, requestOnce } = require('./common/httpClient');
const { sanitizeForCodeSpan } = require('./common/textSafety');

const TOOL_NAME = 'cookieParser';
const TITLE = '🍪 *Cookie Parser*';
const MAX_HOPS = 5;
const MAX_COOKIES_SHOWN = 30;

function cookieMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('ℹ️ Формат cookie-файлов', 'network:cookieHelp')],
    [Markup.button.callback('⬅ Назад', 'network:home')],
  ]);
}

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitInput', {});
  await ctx.editMessageText(
    [
      `${TITLE}`,
      '',
      ' Извлекает и структурирует cookies из HTTP-заголовков или экспортированных cookie-файлов',
      ' Пришлите:',
      '🔗 ссылку: бот получит cookies из заголовков ответа сайта (Set-Cookie);',
      '📁 файл: бот разберёт его как cookie-файл (Netscape/JSON-экспорт из браузерных расширений).',
    ].join('\n'),
    { parse_mode: 'Markdown', ...cookieMenuKeyboard() },
  );
}

function looksLikeUrl(text) {
  const trimmed = text.trim();
  if (/^https?:\/\//i.test(trimmed)) return true;
  // Простая эвристика: "example.com", "example.com/path" — без пробелов и с точкой в первом токене
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed.split(/\s+/)[0]) && !trimmed.includes(' ');
}

/**
 * Разбирает одну строку заголовка Set-Cookie на имя/значение и атрибуты.
 * @param {string} setCookieLine
 */
function parseSetCookieLine(setCookieLine) {
  const parts = setCookieLine.split(';').map((p) => p.trim());
  const [nameValue, ...attrParts] = parts;
  const eqIndex = nameValue.indexOf('=');
  if (eqIndex === -1) return null;

  const name = nameValue.slice(0, eqIndex).trim();
  const value = nameValue.slice(eqIndex + 1).trim();

  const attrs = attrParts.map((attr) => {
    const [key, val] = attr.split('=');
    return val ? `${key.trim()}=${val.trim()}` : key.trim();
  });

  return { name, value, attrs };
}

function truncateValue(value, max = 50) {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function formatCookiesList(cookies) {
  const shown = cookies.slice(0, MAX_COOKIES_SHOWN);
  const lines = shown.map((c) => {
    const attrsText = c.attrs && c.attrs.length ? `\n  \`${sanitizeForCodeSpan(c.attrs.join(', '))}\`` : '';
    return `🍪 \`${sanitizeForCodeSpan(c.name)}\` = \`${sanitizeForCodeSpan(truncateValue(c.value))}\`${attrsText}`;
  });

  if (cookies.length > MAX_COOKIES_SHOWN) {
    lines.push(`\n_...и ещё ${cookies.length - MAX_COOKIES_SHOWN}_`);
  }

  return lines.join('\n');
}

/**
 * Получает cookies с сайта, следуя редиректам и собирая Set-Cookie на каждом шаге,
 * потому что сессионные cookie нередко выставляются именно в момент редиректа.
 * @param {string} rawUrl
 */
async function fetchCookiesFromUrl(rawUrl) {
  let currentUrl = normalizeUrl(rawUrl);
  const collected = new Map(); // name -> parsed cookie (последний встреченный побеждает)

  for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
    // eslint-disable-next-line no-await-in-loop
    const result = await requestOnce(currentUrl, { method: 'GET' });
    const setCookieHeader = result.headers['set-cookie'];

    if (setCookieHeader) {
      const lines = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
      lines.forEach((line) => {
        const parsed = parseSetCookieLine(line);
        if (parsed) collected.set(parsed.name, parsed);
      });
    }

    if ([301, 302, 303, 307, 308].includes(result.statusCode) && result.headers.location) {
      currentUrl = new URL(result.headers.location, currentUrl);
      continue;
    }

    break;
  }

  return [...collected.values()];
}

function parseNetscapeFormat(content) {
  const cookies = [];
  content.split('\n').forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const fields = trimmed.split('\t');
    if (fields.length < 7) return;
    const [domain, , path, secure, expiration, name, value] = fields;
    const attrs = [`Domain=${domain}`, `Path=${path}`];
    if (secure === 'TRUE') attrs.push('Secure');
    if (expiration && expiration !== '0') {
      const expDate = new Date(Number(expiration) * 1000);
      if (!Number.isNaN(expDate.getTime())) attrs.push(`Expires=${expDate.toISOString().slice(0, 10)}`);
    } else {
      attrs.push('session');
    }
    cookies.push({ name, value, attrs });
  });
  return cookies;
}

function parseJsonFormat(content) {
  const parsed = JSON.parse(content);
  const array = Array.isArray(parsed) ? parsed : parsed.cookies;
  if (!Array.isArray(array)) throw new Error('not a cookie array');

  return array.map((item) => {
    const attrs = [];
    if (item.domain) attrs.push(`Domain=${item.domain}`);
    if (item.path) attrs.push(`Path=${item.path}`);
    if (item.secure) attrs.push('Secure');
    if (item.httpOnly) attrs.push('HttpOnly');
    if (item.sameSite) attrs.push(`SameSite=${item.sameSite}`);
    if (item.expirationDate) {
      const expDate = new Date(item.expirationDate * 1000);
      if (!Number.isNaN(expDate.getTime())) attrs.push(`Expires=${expDate.toISOString().slice(0, 10)}`);
    } else if (item.session) {
      attrs.push('session');
    }
    return { name: item.name, value: String(item.value ?? ''), attrs };
  }).filter((c) => c.name);
}

function parseRawHeaderFormat(content) {
  const withoutPrefix = content.replace(/^cookie:\s*/i, '').trim();
  return withoutPrefix.split(';')
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const eqIndex = pair.indexOf('=');
      if (eqIndex === -1) return null;
      return { name: pair.slice(0, eqIndex).trim(), value: pair.slice(eqIndex + 1).trim(), attrs: [] };
    })
    .filter(Boolean);
}

function parseCookieFileContent(content) {
  const trimmed = content.trim();

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const cookies = parseJsonFormat(trimmed);
      if (cookies.length) return { cookies, format: 'JSON' };
    } catch (err) {
      // не JSON-формат — пробуем дальше
    }
  }

  if (trimmed.includes('\t')) {
    const cookies = parseNetscapeFormat(trimmed);
    if (cookies.length) return { cookies, format: 'Netscape' };
  }

  const cookies = parseRawHeaderFormat(trimmed);
  return { cookies, format: 'raw Cookie-заголовок' };
}

function registerActions(bot) {
  bot.action('network:tool:cookieParser', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });

   bot.action('network:cookieHelp', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.editMessageText(
      [
  'ℹ️ *Гайд по cookie*',
  '',
  '*Какие бывают cookie?*',
  '',
  '*Сессионные*: временные cookie, которые хранятся только во время сессии браузера и обычно удаляются после его закрытия.',
  '',
  '*Постоянные*: сохраняются на устройстве до указанного срока действия (`expirationDate`) и используются для запоминания настроек и состояния пользователя.',
  '',
  '*HttpOnly*: cookie, недоступные JavaScript-коду через `document.cookie`. Обычно используются для хранения сессионных идентификаторов и других чувствительных данных.',
  '',
  '*Secure*: передаются браузером только через HTTPS-соединение.',
  '',
  '*SameSite*: определяют, когда cookie может передаваться при запросах между разными сайтами. Основные значения: `Strict`, `Lax` и `None`.',
  '',
  '*По источнику:*',
  '',
  '*First-party*: установлены непосредственно сайтом, который открыт в браузере.',
  '',
  '*Third-party*: установлены сторонним доменом, например сервисом аналитики, рекламной сетью или внешним виджетом.',
  '',
  '*Принимаемые форматы cookie-файлов:*',
  '',
  '*Netscape (.txt)*: классический формат curl/wget. Каждая строка — 7 полей через табуляцию: домен, включая поддомены, путь, secure-флаг, срок действия (unix-время), имя, значение.',
  '',
  '*JSON-экспорт*: формат браузерных расширений (Cookie-Editor, EditThisCookie и т.п.): массив объектов с полями `name`, `value`, `domain`, `path`, `expirationDate`, `httpOnly`, `secure`, `sameSite`.',
  '',
  '*Сырой заголовок Cookie*: просто строка вида `name1=value1; name2=value2`, как её можно скопировать из вкладки Network в DevTools.',
  '',
  'Бот сам определяет формат присланного файла: просто загрузите файл в этот инструмент.',
].join('\n'),
      { parse_mode: 'Markdown', ...backOnly('network:tool:cookieParser') },
    );
  });
}

async function handleTextInput(ctx, text) {
  const trimmed = text.trim();
  clearAwaitingInput(ctx);

  if (!looksLikeUrl(trimmed)) {
    await ctx.reply(
      `${TITLE}\n\n⚠️ Это не похоже на ссылку. Отправьте URL сайта или файл с cookies.`,
      { parse_mode: 'Markdown', ...cookieMenuKeyboard() },
    );
    return;
  }

  const processingMsg = await sendProcessingMessage(ctx, '⏳ Получаю cookies с сайта...');

  try {
    const cookies = await fetchCookiesFromUrl(trimmed);
    await deleteProcessingMessage(ctx, processingMsg);

    if (!cookies.length) {
      await ctx.reply(`${TITLE}\n\n❌ Сайт не установил ни одного cookie в ответе (Set-Cookie отсутствует).`, {
        parse_mode: 'Markdown',
        ...cookieMenuKeyboard(),
      });
      return;
    }

    await ctx.reply(`${TITLE}\n\n✅ Найдено cookies: ${cookies.length}\n\n${formatCookiesList(cookies)}`, {
      parse_mode: 'Markdown',
      ...cookieMenuKeyboard(),
    });
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMsg);
    await ctx.reply(`${TITLE}\n\n❌ Не удалось получить cookies с этого сайта.`, {
      parse_mode: 'Markdown',
      ...cookieMenuKeyboard(),
    });
  }
}

async function handleFileInput(ctx, file) {
  try {
    const content = await fs.readFile(file.localPath, 'utf8');
    const { cookies, format } = parseCookieFileContent(content);

    if (!cookies.length) {
      await ctx.reply(
        `${TITLE}\n\n❌ Не удалось распознать cookies в файле. Проверьте формат (см. кнопку "Формат cookie-файлов").`,
        { parse_mode: 'Markdown', ...cookieMenuKeyboard() },
      );
      return;
    }

    await ctx.reply(
      `${TITLE}\n\n✅ Формат: ${format}. Найдено cookies: ${cookies.length}\n\n${formatCookiesList(cookies)}`,
      { parse_mode: 'Markdown', ...cookieMenuKeyboard() },
    );
  } catch (err) {
    console.error('cookieParser file error:', err);
    await ctx.reply(
      `${TITLE}\n\n⚠️ Не удалось прочитать файл. Проверьте, что это текстовый cookie-файл.`,
      { parse_mode: 'Markdown', ...cookieMenuKeyboard() },
    );
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

module.exports = { TOOL_NAME, registerActions, handleTextInput, handleFileInput };
