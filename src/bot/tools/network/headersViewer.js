const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { normalizeUrl, requestWithRedirects } = require('./common/httpClient');

const TOOL_NAME = 'headersViewer';
// Что принимает инструмент на шаге ввода адреса: проверка делается централизованно
// в textInputRouter (IP не попадёт в URL-инструмент и наоборот), а suggestFor задаёт,
// в какие подборки "что сделать с этим адресом" инструмент попадает.
const TARGET_INPUT = { steps: ['awaitUrl'], accepts: ['url', 'domain'], suggestFor: ['url', 'domain'], inputMode: 'raw' };
const TITLE = '📋 *Headers Viewer*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitUrl', {});
  await ctx.editMessageText(`${TITLE}\n\nПолучает HTTP-заголовки ответа и показывает параметры, которые сервер передаёт клиенту. \n\n✏️ Отправьте ссылку для просмотра заголовков ответа (например, \`example.com\`):`, {
    parse_mode: 'Markdown',
    ...backOnly('network:home'),
  });
}

function escapeMarkdown(value) {
  return String(value).replace(/([_*`[\]])/g, '\\$1');
}

async function showResult(ctx, rawUrl) {
  const result = await requestWithRedirects(rawUrl, { method: 'GET' });

  const headerLines = result.headers
    ? Object.entries(result.headers).map(([key, value]) => `*${escapeMarkdown(key)}:* ${escapeMarkdown(Array.isArray(value) ? value.join('; ') : value)}`)
    : [];

  const text = [
    `✅ ${result.statusCode} ${escapeMarkdown(result.statusMessage)}`,
    `URL: \`${result.finalUrl}\``,
    result.redirectChain.length ? `Редиректов: ${result.redirectChain.length}` : null,
    '',
    headerLines.join('\n') || '_заголовки отсутствуют_',
  ].filter(Boolean).join('\n');

  await ctx.reply(`${TITLE}\n\n${text.slice(0, 3900)}`, { parse_mode: 'Markdown', ...backOnly('network:home') });
}

function registerActions(bot) {
  bot.action('network:tool:headersViewer', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  clearAwaitingInput(ctx);

  let url;
  try {
    url = normalizeUrl(text);
  } catch (err) {
    await ctx.reply(`${TITLE}\n\n⚠️ Введите корректную ссылку.`, { parse_mode: 'Markdown', ...backOnly('network:home') });
    return;
  }

  const processingMsg = await sendProcessingMessage(ctx, `⏳ Запрашиваю заголовки ${url.hostname}...`);

  try {
    await showResult(ctx, url.href);
    await deleteProcessingMessage(ctx, processingMsg);
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMsg);
    await ctx.reply(`${TITLE}\n\n❌ Не удалось получить заголовки. Проверьте ссылку и доступность сайта.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  }
}

module.exports = { TOOL_NAME, TARGET_INPUT, registerActions, handleTextInput };
