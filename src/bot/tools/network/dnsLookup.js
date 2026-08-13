const dns = require('dns').promises;
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { sanitizeForCodeSpan } = require('./common/textSafety');

const TOOL_NAME = 'dnsLookup';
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
  await ctx.editMessageText(`${TITLE}\n\n Определяет DNS-записи домена и показывает, как он связан с сетевой инфраструктурой. \n\n✏️ Отправьте домен (например, \`example.com\`):`, {
    parse_mode: 'Markdown',
    ...backOnly('network:home'),
  });
}

function cleanDomain(text) {
  return String(text || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/^www\./i, '');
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
  const domain = cleanDomain(text);
  clearAwaitingInput(ctx);

  if (!domain || !domain.includes('.')) {
    await ctx.reply(`${TITLE}\n\n⚠️ Введите корректный домен, например \`example.com\`.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
    return;
  }

  try {
    await showResult(ctx, domain);
  } catch (err) {
    console.error('dnsLookup error:', err);
    await ctx.reply(`${TITLE}\n\n⚠️ Не удалось выполнить DNS-запрос.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  }
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
