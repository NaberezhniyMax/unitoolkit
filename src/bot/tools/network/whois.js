const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { lookupDomainWhois, parseWhoisFields } = require('./common/whoisClient');

const TOOL_NAME = 'whois';
const TITLE = '🌐 *Whois*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitDomain', {});
  await ctx.editMessageText(`${TITLE}\n\nЗапрашивает регистрационные сведения о домене через WHOIS-сервер.\n\n✏️ Отправьте домен (например, \`example.com\`):`, {
    parse_mode: 'Markdown',
    ...backOnly('network:home'),
  });
}

function cleanDomain(text) {
  return String(text || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/^www\./i, '')
    .toLowerCase();
}

function escapeMarkdown(value) {
  return String(value).replace(/([_*`[\]])/g, '\\$1');
}

async function showResult(ctx, domain) {
  const { raw, server } = await lookupDomainWhois(domain);

  if (/no match|not found|no entries found|no data found|status:\s*free/i.test(raw)) {
    await ctx.reply(`${TITLE}\n\n❌ Домен \`${domain}\` свободен или не зарегистрирован.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
    return;
  }

  const fields = parseWhoisFields(raw);
  const fieldEntries = Object.entries(fields);

  if (!fieldEntries.length) {
    // Не удалось распознать структурированные поля — показываем сырой ответ,
    // так пользователь всё равно получает пользу от запроса.
    await ctx.reply(
      `${TITLE}\n\n✅ Домен: \`${domain}\`\n(сервер: ${server})\n\n⚠️ Не удалось распознать структурированные поля, вот сырой ответ:\n\n\`\`\`\n${raw.trim().slice(0, 2500)}\n\`\`\``,
      { parse_mode: 'Markdown', ...backOnly('network:home') },
    );
    return;
  }

  const text = fieldEntries.map(([label, value]) => `*${label}:* ${escapeMarkdown(value)}`).join('\n');

  await ctx.reply(`${TITLE}\n\n✅ Домен: \`${domain}\`\n(сервер: ${server})\n\n${text}`, {
    parse_mode: 'Markdown',
    ...backOnly('network:home'),
  });
}

function registerActions(bot) {
  bot.action('network:tool:whois', async (ctx) => {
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

  const processingMsg = await sendProcessingMessage(ctx, `⏳ Запрашиваю WHOIS для ${domain}...`);

  try {
    await showResult(ctx, domain);
    await deleteProcessingMessage(ctx, processingMsg);
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMsg);
    console.error('whois error:', err);
    await ctx.reply(`${TITLE}\n\n⚠️ Не удалось выполнить WHOIS-запрос. Возможно, зона не поддерживается или WHOIS-сервер недоступен.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  }
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
