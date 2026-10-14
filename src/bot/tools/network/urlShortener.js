const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { normalizeUrl } = require('./common/httpClient');

const TOOL_NAME = 'urlShortener';
// Что принимает инструмент на шаге ввода адреса: проверка делается централизованно
// в textInputRouter (IP не попадёт в URL-инструмент и наоборот), а suggestFor задаёт,
// в какие подборки "что сделать с этим адресом" инструмент попадает.
const TARGET_INPUT = { steps: ['awaitUrl'], accepts: ['url', 'domain'], suggestFor: ['url'], inputMode: 'raw' };
const TITLE = '🔗 *URL Shortener*';
const API_URL = 'https://tinyurl.com/api-create.php?url=';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitUrl', {});
  await ctx.editMessageText(`${TITLE}\n\nСокращает URL, делая его более компактным и удобным для использования.\n\n✏️ Отправьте ссылку, которую нужно сократить:`, {
    parse_mode: 'Markdown',
    ...backOnly('network:home'),
  });
}

async function shortenUrl(longUrl) {
  const response = await fetch(`${API_URL}${encodeURIComponent(longUrl)}`);
  const body = (await response.text()).trim();

  if (!response.ok || !/^https?:\/\//i.test(body)) {
    throw new Error(body || `HTTP ${response.status}`);
  }

  return body;
}

function registerActions(bot) {
  bot.action('network:tool:urlShortener', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  clearAwaitingInput(ctx);

  let normalized;
  try {
    normalized = normalizeUrl(text);
  } catch (err) {
    await ctx.reply(`${TITLE}\n\n⚠️ Введите корректную ссылку.`, { parse_mode: 'Markdown', ...backOnly('network:home') });
    return;
  }

  const processingMsg = await sendProcessingMessage(ctx, '⏳ Сокращаю ссылку...');

  try {
    const shortUrl = await shortenUrl(normalized.href);
    await ctx.reply(`${TITLE}\n\n✅ Готово:\n\`${shortUrl}\`\n\nИсходная ссылка:\n${normalized.href}`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  } catch (err) {
    console.error('urlShortener error:', err);
    await ctx.reply(`${TITLE}\n\n⚠️ Не удалось сократить ссылку. Сервис TinyURL недоступен или ссылка некорректна.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  } finally {
    await deleteProcessingMessage(ctx, processingMsg);
  }
}

module.exports = { TOOL_NAME, TARGET_INPUT, registerActions, handleTextInput };
