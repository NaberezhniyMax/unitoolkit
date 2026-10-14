const http = require('http');
const dns = require('dns').promises;
const net = require('net');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { escapeMarkdown } = require('./common/textSafety');

const TOOL_NAME = 'geoip';
// Что принимает инструмент на шаге ввода адреса: проверка делается централизованно
// в textInputRouter (IP не попадёт в URL-инструмент и наоборот), а suggestFor задаёт,
// в какие подборки "что сделать с этим адресом" инструмент попадает.
const TARGET_INPUT = { steps: ['awaitTarget'], accepts: ['ip', 'domain', 'url'], suggestFor: ['ip', 'domain'], inputMode: 'host', keywords: ['me'] };
const TITLE = '🌍 *GeoIP*';
// ip-api.com — бесплатный публичный API геолокации по IP. Бесплатный тариф отдаёт
// ответ только по HTTP (без TLS), поэтому здесь используется модуль http, а не https.
const API_HOST = 'ip-api.com';
const REQUEST_TIMEOUT_MS = 6000;

function cleanInput(text) {
  return String(text || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
}

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitTarget', {});
  await ctx.editMessageText(
    `${TITLE}\n\n✏️ Отправьте IP-адрес или домен.\n\n💡 Отправьте \`me\`, чтобы узнать геолокацию IP-адреса сервера, на котором работает бот (это не IP вашего устройства ибо Telegram Bot API не дает такой возможности).`,
    { parse_mode: 'Markdown', ...backOnly('network:home') },
  );
}

function fetchGeoIp(target) {
  const path = target ? `/json/${encodeURIComponent(target)}?fields=status,message,country,regionName,city,zip,lat,lon,timezone,isp,org,as,query` : '/json/?fields=status,message,country,regionName,city,zip,lat,lon,timezone,isp,org,as,query';

  return new Promise((resolve, reject) => {
    const req = http.get(
      { host: API_HOST, path, timeout: REQUEST_TIMEOUT_MS },
      (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function resolveToIp(target) {
  if (net.isIP(target)) return target;
  const addresses = await dns.resolve4(target).catch(() => dns.resolve6(target));
  if (!addresses || !addresses.length) throw new Error('dns resolution failed');
  return addresses[0];
}

async function showResult(ctx, target) {
  const info = await fetchGeoIp(target === 'me' ? '' : target);

  if (info.status !== 'success') {
    throw new Error(info.message || 'lookup failed');
  }

  const lines = [
    `IP: \`${info.query}\``,
    `*Страна:* ${escapeMarkdown(info.country) || 'неизвестно'}`,
    `*Регион:* ${escapeMarkdown(info.regionName) || 'неизвестно'}`,
    `*Город:* ${escapeMarkdown(info.city) || 'неизвестно'}`,
    info.zip ? `*Индекс:* ${escapeMarkdown(info.zip)}` : null,
    `*Координаты:* ${info.lat}, ${info.lon}`,
    `*Часовой пояс:* ${escapeMarkdown(info.timezone) || 'неизвестно'}`,
    `*Провайдер (ISP):* ${escapeMarkdown(info.isp) || 'неизвестно'}`,
    `*Организация:* ${escapeMarkdown(info.org) || 'неизвестно'}`,
    info.as ? `*AS:* ${escapeMarkdown(info.as)}` : null,
  ].filter(Boolean).join('\n');

  await ctx.reply(`${TITLE}\n\n✅ ${lines}`, { parse_mode: 'Markdown', ...backOnly('network:home') });
}

function registerActions(bot) {
  bot.action('network:tool:geoip', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  const raw = String(text || '').trim();
  clearAwaitingInput(ctx);

  if (!raw) {
    await ctx.reply(`${TITLE}\n\n⚠️ Введите IP-адрес, домен или \`me\`.`, { parse_mode: 'Markdown', ...backOnly('network:home') });
    return;
  }

  const target = raw.toLowerCase() === 'me' ? 'me' : cleanInput(raw);
  const processingMsg = await sendProcessingMessage(ctx, '⏳ Определяю геолокацию...');

  try {
    // ip-api.com сам умеет резолвить домены, но резолвим явно заранее — так
    // сообщение об ошибке для несуществующего домена получается понятнее.
    const lookupTarget = target === 'me' || net.isIP(target) ? target : await resolveToIp(target);
    await showResult(ctx, lookupTarget);
    await deleteProcessingMessage(ctx, processingMsg);
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMsg);
    await ctx.reply(`${TITLE}\n\n❌ Не удалось определить геолокацию для \`${raw}\`.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  }
}

module.exports = { TOOL_NAME, TARGET_INPUT, registerActions, handleTextInput };
