const { Markup } = require('telegraf');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../utils/session');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { normalizeUrl, requestWithRedirects } = require('./common/httpClient');

const TOOL_NAME = 'httpTester';
// Что принимает инструмент на шаге ввода адреса: проверка делается централизованно
// в textInputRouter (IP не попадёт в URL-инструмент и наоборот), а suggestFor задаёт,
// в какие подборки "что сделать с этим адресом" инструмент попадает.
const TARGET_INPUT = {
  steps: ['awaitUrl'],
  accepts: ['url', 'domain'],
  suggestFor: ['url', 'domain'],
  inputMode: 'raw',
  skipDefaultEntry: true,
  entryActions: [{ pattern: /^http:method:([A-Z]+)$/, params: (match) => ({ method: match[1] }) }],
};
const TITLE = '🧪 *HTTP Tester*';
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];
const METHODS_WITH_BODY = new Set(['POST', 'PUT', 'PATCH']);

function methodMenuKeyboard() {
  const rows = [];
  for (let i = 0; i < METHODS.length; i += 3) {
    rows.push(METHODS.slice(i, i + 3).map((m) => Markup.button.callback(m, `http:method:${m}`)));
  }
  rows.push([Markup.button.callback('⬅ Назад', 'network:home')]);
  return Markup.inlineKeyboard(rows);
}

async function showMethodMenu(ctx) {
  clearAwaitingInput(ctx);
  await ctx.editMessageText(`${TITLE} \n\nОтправляет HTTP-запрос к серверу и показывает его ответ, статус и основные заголовки.\n\n📖 Гайд по запросам:\nGET - получить данные\nPOST - отправить данные\nPUT - обновить данные\nPATCH - частично обновить данные\nDELETE - удалить данные\n\nВыберите HTTP-метод:`, { parse_mode: 'Markdown', ...methodMenuKeyboard() });
}

async function askForUrl(ctx, method) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitUrl', { method });
  await ctx.editMessageText(`${TITLE}\n\nМетод: *${method}*\n\n✏️ Отправьте URL:`, {
    parse_mode: 'Markdown',
    ...backOnly('network:tool:httpTester'),
  });
}

async function askForBody(ctx, method, url) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitBody', { method, url });
  await ctx.reply(
    `${TITLE}\n\nМетод: *${method}*\nURL: \`${url}\`\n\n✏️ Отправьте тело запроса (например, JSON), либо отправьте \`-\`, чтобы отправить запрос без тела:`,
    { parse_mode: 'Markdown', ...backOnly('network:tool:httpTester') },
  );
}

function escapeMarkdown(value) {
  return String(value).replace(/([_*`[\]])/g, '\\$1');
}

async function runRequest(ctx, method, rawUrl, body) {
  const processingMsg = await sendProcessingMessage(ctx, `⏳ Отправляю ${method} запрос...`);

  try {
    const headers = body ? { 'Content-Type': 'application/json' } : {};
    const result = await requestWithRedirects(rawUrl, { method, headers, body, maxRedirects: method === 'GET' || method === 'HEAD' ? 5 : 0 });
    await deleteProcessingMessage(ctx, processingMsg);

    const bodyPreview = result.body ? result.body.slice(0, 800) : '_(пусто)_';
    const text = [
      `✅ *${result.statusCode}* ${escapeMarkdown(result.statusMessage)}`,
      `⏱ ${result.timeMs} мс · ${Buffer.byteLength(result.body || '')} байт`,
      `URL: \`${result.finalUrl}\``,
      result.headers['content-type'] ? `Content-Type: \`${result.headers['content-type']}\`` : null,
      '',
      '*Тело ответа:*',
      `\`\`\`\n${bodyPreview}\n\`\`\``,
    ].filter(Boolean).join('\n');

    await ctx.reply(`${TITLE}\n\n${text.slice(0, 3900)}`, { parse_mode: 'Markdown', ...backOnly('network:home') });
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMsg);
    await ctx.reply(`${TITLE}\n\n❌ Запрос не удался: сайт недоступен или не отвечает вовремя.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  }
}

function registerActions(bot) {
  bot.action('network:tool:httpTester', async (ctx) => {
    await ctx.answerCbQuery();
    await showMethodMenu(ctx);
  });

  METHODS.forEach((method) => {
    bot.action(`http:method:${method}`, async (ctx) => {
      await ctx.answerCbQuery();
      await askForUrl(ctx, method);
    });
  });
}

async function handleTextInput(ctx, text) {
  const awaiting = getAwaitingInput(ctx);

  if (awaiting.step === 'awaitUrl') {
    const { method } = awaiting.params;
    let url;
    try {
      url = normalizeUrl(text);
    } catch (err) {
      await ctx.reply(`${TITLE}\n\n⚠️ Введите корректный URL.`, { parse_mode: 'Markdown', ...backOnly('network:home') });
      clearAwaitingInput(ctx);
      return;
    }

    if (METHODS_WITH_BODY.has(method)) {
      await askForBody(ctx, method, url.href);
    } else {
      clearAwaitingInput(ctx);
      await runRequest(ctx, method, url.href, null);
    }
    return;
  }

  if (awaiting.step === 'awaitBody') {
    const { method, url } = awaiting.params;
    clearAwaitingInput(ctx);
    const body = text.trim() === '-' ? null : text;
    await runRequest(ctx, method, url, body);
  }
}

module.exports = { TOOL_NAME, TARGET_INPUT, registerActions, handleTextInput };
