const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { lookupDomainWhois, parseWhoisFields } = require('./common/whoisClient');
const { classifyHost } = require('./common/hostInput');

const TOOL_NAME = 'whois';
// Что принимает инструмент на шаге ввода адреса: проверка делается централизованно
// в textInputRouter (IP не попадёт в URL-инструмент и наоборот), а suggestFor задаёт,
// в какие подборки "что сделать с этим адресом" инструмент попадает.
const TARGET_INPUT = { steps: ['awaitDomain'], accepts: ['ip', 'domain', 'url'], suggestFor: ['ip', 'domain'], inputMode: 'host' };
const TITLE = '🌐 *Whois*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitDomain', {});
  await ctx.editMessageText(`${TITLE}\n\nЗапрашивает регистрационные сведения о домене или IP-адресе через WHOIS-сервер.\n\n✏️ Отправьте домен (например, \`example.com\`) или IP-адрес:`, {
    parse_mode: 'Markdown',
    ...backOnly('network:home'),
  });
}

function escapeMarkdown(value) {
  return String(value).replace(/([_*`[\]])/g, '\\$1');
}

async function showResult(ctx, host, kind) {
  const { raw, server } = await lookupDomainWhois(host);
  const label = kind === 'ip' ? 'IP' : 'Домен';

  // Проверка "свободен/не найден" актуальна только для доменов — у IP-адресов
  // и подсетей всегда есть владелец (RIR или организация), "свободных" IP не бывает.
  if (kind === 'domain' && /no match|not found|no entries found|no data found|status:\s*free/i.test(raw)) {
    await ctx.reply(`${TITLE}\n\n❌ Домен \`${host}\` свободен или не зарегистрирован.`, {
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
      `${TITLE}\n\n✅ ${label}: \`${host}\`\n(сервер: ${server})\n\n⚠️ Не удалось распознать структурированные поля, вот сырой ответ:\n\n\`\`\`\n${raw.trim().slice(0, 2500)}\n\`\`\``,
      { parse_mode: 'Markdown', ...backOnly('network:home') },
    );
    return;
  }

  const text = fieldEntries.map(([fieldLabel, value]) => `*${fieldLabel}:* ${escapeMarkdown(value)}`).join('\n');

  await ctx.reply(`${TITLE}\n\n✅ ${label}: \`${host}\`\n(сервер: ${server})\n\n${text}`, {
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
  const { host, kind } = classifyHost(text);
  clearAwaitingInput(ctx);

  if (!kind) {
    await ctx.reply(`${TITLE}\n\n⚠️ Введите корректный домен (например, \`example.com\`) или IP-адрес.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
    return;
  }

  const processingMsg = await sendProcessingMessage(ctx, `⏳ Запрашиваю WHOIS для ${host}...`);

  try {
    await showResult(ctx, host, kind);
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

module.exports = { TOOL_NAME, TARGET_INPUT, registerActions, handleTextInput };
