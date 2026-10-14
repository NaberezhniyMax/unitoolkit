const dns = require('dns').promises;
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { sanitizeForCodeSpan } = require('./common/textSafety');
const { classifyHost } = require('./common/hostInput');

const TOOL_NAME = 'dnsLookup';
// Что принимает инструмент на шаге ввода адреса: проверка делается централизованно
// в textInputRouter (IP не попадёт в URL-инструмент и наоборот), а suggestFor задаёт,
// в какие подборки "что сделать с этим адресом" инструмент попадает.
const TARGET_INPUT = { steps: ['awaitDomain'], accepts: ['ip', 'domain', 'url'], suggestFor: ['ip', 'domain'], inputMode: 'host' };
const TITLE = '🔎 *DNS Lookup*';

const RECORD_RESOLVERS = [
  ['A', (domain) => dns.resolve4(domain)],
  ['AAAA', (domain) => dns.resolve6(domain)],
  ['CNAME', (domain) => dns.resolveCname(domain)],
  ['MX', (domain) => dns.resolveMx(domain).then((records) => records
    .sort((a, b) => a.priority - b.priority)
    .map((r) => `${r.exchange} (priority ${r.priority})`))],
  ['TXT', (domain) => dns.resolveTxt(domain).then((records) => records.map((chunks) => chunks.join('')))],
  ['NS', (domain) => dns.resolveNs(domain)],
];

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitDomain', {});
  await ctx.editMessageText(`${TITLE}\n\n Определяет DNS-записи домена, а для IP-адреса — обратную (PTR) запись. \n\n✏️ Отправьте домен (например, \`example.com\`) или IP-адрес:`, {
    parse_mode: 'Markdown',
    ...backOnly('network:home'),
  });
}

async function showIpResult(ctx, ip) {
  try {
    const hostnames = await dns.reverse(ip);
    if (!hostnames.length) throw new Error('no ptr');

    const text = `*PTR:*\n${hostnames.map((h) => `\`${sanitizeForCodeSpan(h)}\``).join('\n')}`;
    await ctx.reply(`${TITLE}\n\n✅ IP: \`${ip}\`\n\n${text}`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  } catch (err) {
    await ctx.reply(`${TITLE}\n\n❌ Для IP \`${ip}\` не найдена обратная (PTR) запись.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  }
}

async function showResult(ctx, domain) {
  const results = await Promise.all(
    RECORD_RESOLVERS.map(async ([type, resolver]) => {
      try {
        const records = await resolver(domain);
        return [type, records];
      } catch (err) {
        return [type, null];
      }
    }),
  );

  const found = results.filter(([, records]) => records && records.length);

  if (!found.length) {
    await ctx.reply(`${TITLE}\n\n❌ Не удалось найти DNS-записи для \`${domain}\`. Проверьте, что домен существует.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
    return;
  }

  const text = found
    .map(([type, records]) => `*${type}:*\n${records.map((r) => `\`${sanitizeForCodeSpan(r)}\``).join('\n')}`)
    .join('\n\n');

  await ctx.reply(`${TITLE}\n\n✅ Домен: \`${domain}\`\n\n${text}`, {
    parse_mode: 'Markdown',
    ...backOnly('network:home'),
  });
}

function registerActions(bot) {
  bot.action('network:tool:dnsLookup', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  const { host, kind } = classifyHost(text);
  clearAwaitingInput(ctx);

  if (!kind) {
    await ctx.reply(`${TITLE}\n\n⚠️ Введите корректный домен (например, \`example.com\`) или IP-адрес.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
    return;
  }

  try {
    if (kind === 'ip') {
      await showIpResult(ctx, host);
    } else {
      await showResult(ctx, host);
    }
  } catch (err) {
    console.error('dnsLookup error:', err);
    await ctx.reply(`${TITLE}\n\n⚠️ Не удалось выполнить DNS-запрос.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  }
}

module.exports = { TOOL_NAME, TARGET_INPUT, registerActions, handleTextInput };
