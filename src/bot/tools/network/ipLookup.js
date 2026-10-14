const dns = require('dns').promises;
const net = require('net');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'ipLookup';
// Что принимает инструмент на шаге ввода адреса: проверка делается централизованно
// в textInputRouter (IP не попадёт в URL-инструмент и наоборот), а suggestFor задаёт,
// в какие подборки "что сделать с этим адресом" инструмент попадает.
const TARGET_INPUT = { steps: ['awaitTarget'], accepts: ['ip', 'domain', 'url'], suggestFor: ['ip', 'domain'], inputMode: 'host' };
const TITLE = '🌎 *IP Lookup*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitTarget', {});
  await ctx.editMessageText(
    `${TITLE}\n\n✏️ Отправьте домен, чтобы узнать его IP-адреса (например, \`example.com\`), или IP-адрес, чтобы узнать связанный с ним хостнейм.`,
    { parse_mode: 'Markdown', ...backOnly('network:home') },
  );
}

function cleanInput(text) {
  return String(text || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
}

async function lookupDomain(domain) {
  const [ipv4, ipv6] = await Promise.all([
    dns.resolve4(domain).catch(() => []),
    dns.resolve6(domain).catch(() => []),
  ]);

  if (!ipv4.length && !ipv6.length) {
    throw new Error('no records');
  }

  const lines = [];
  if (ipv4.length) lines.push(`*IPv4:*\n${ipv4.map((ip) => `\`${ip}\``).join('\n')}`);
  if (ipv6.length) lines.push(`*IPv6:*\n${ipv6.map((ip) => `\`${ip}\``).join('\n')}`);
  return `✅ Домен: \`${domain}\`\n\n${lines.join('\n\n')}`;
}

async function lookupIp(ip) {
  const hostnames = await dns.reverse(ip);
  if (!hostnames.length) throw new Error('no ptr');
  return `✅ IP: \`${ip}\`\n\n*Хостнейм (PTR):*\n${hostnames.map((h) => `\`${h}\``).join('\n')}`;
}

function registerActions(bot) {
  bot.action('network:tool:ipLookup', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  const target = cleanInput(text);
  clearAwaitingInput(ctx);

  if (!target) {
    await ctx.reply(`${TITLE}\n\n⚠️ Введите домен или IP-адрес.`, { parse_mode: 'Markdown', ...backOnly('network:home') });
    return;
  }

  const isIp = net.isIP(target) !== 0;

  try {
    const resultText = isIp ? await lookupIp(target) : await lookupDomain(target);
    await ctx.reply(`${TITLE}\n\n${resultText}`, { parse_mode: 'Markdown', ...backOnly('network:home') });
  } catch (err) {
    const message = isIp
      ? 'Не удалось найти хостнейм для этого IP (обратная PTR-запись отсутствует).'
      : 'Не удалось найти IP-адреса для этого домена.';
    await ctx.reply(`${TITLE}\n\n❌ ${message}`, { parse_mode: 'Markdown', ...backOnly('network:home') });
  }
}

module.exports = { TOOL_NAME, TARGET_INPUT, registerActions, handleTextInput };
