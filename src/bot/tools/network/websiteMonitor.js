const { Markup } = require('telegraf');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../utils/session');
const { normalizeUrl, requestWithRedirects } = require('./common/httpClient');

const TOOL_NAME = 'websiteMonitor';
// Что принимает инструмент на шаге ввода адреса: проверка делается централизованно
// в textInputRouter (IP не попадёт в URL-инструмент и наоборот), а suggestFor задаёт,
// в какие подборки "что сделать с этим адресом" инструмент попадает.
const TARGET_INPUT = { steps: ['awaitUrl'], accepts: ['url', 'domain'], suggestFor: ['url', 'domain'], inputMode: 'raw' };
const TITLE = '📡 *Website Monitor*';
const INTERVALS_MIN = [1, 5, 10, 30];

// Мониторинг хранится в памяти процесса (не в сессии и не в БД) — по одному активному
// монитору на чат. Список сбрасывается при перезапуске бота, о чём пользователь
// предупреждается в тексте инструмента.
const activeMonitors = new Map(); // chatId -> { url, intervalMs, timer, lastUp, telegram }

function stopMonitor(chatId) {
  const monitor = activeMonitors.get(chatId);
  if (monitor?.timer) clearInterval(monitor.timer);
  activeMonitors.delete(chatId);
}

async function checkOnce(rawUrl) {
  const startedAt = Date.now();
  try {
    const result = await requestWithRedirects(rawUrl, { method: 'GET', timeoutMs: 8000 });
    return { up: result.statusCode < 400, statusCode: result.statusCode, timeMs: Date.now() - startedAt };
  } catch (err) {
    return { up: false, statusCode: null, timeMs: Date.now() - startedAt };
  }
}

function monitorControlsKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('⏹ Остановить мониторинг', 'monitor:stop')],
    [Markup.button.callback('⬅ Назад', 'network:home')],
  ]);
}

async function startMonitoring(ctx, url, intervalMin) {
  const chatId = ctx.chat.id;
  stopMonitor(chatId); // на чат — только один активный монитор одновременно

  const initial = await checkOnce(url);
  const intervalMs = intervalMin * 60 * 1000;

  const timer = setInterval(async () => {
    const monitor = activeMonitors.get(chatId);
    if (!monitor) return;

    const result = await checkOnce(monitor.url);
    if (result.up !== monitor.lastUp) {
      monitor.lastUp = result.up;
      const statusText = result.up
        ? `✅ Сайт снова доступен (код ${result.statusCode}, ${result.timeMs} мс)`
        : '❌ Сайт стал недоступен';
      try {
        await monitor.telegram.sendMessage(
          chatId,
          `${TITLE}\n\n\`${monitor.url}\`\n\n${statusText}`,
          { parse_mode: 'Markdown', ...monitorControlsKeyboard() },
        );
      } catch (err) {
        // чат мог заблокировать бота — останавливаем мониторинг, чтобы не копить ошибки
        stopMonitor(chatId);
      }
    }
  }, intervalMs);

  activeMonitors.set(chatId, { url, intervalMs, timer, lastUp: initial.up, telegram: ctx.telegram });

  const statusLine = initial.up
    ? `✅ Сайт доступен (код ${initial.statusCode}, ${initial.timeMs} мс)`
    : '❌ Сайт недоступен прямо сейчас';

  await ctx.editMessageText(
    [
      `${TITLE}`,
      '',
      `\`${url}\``,
      `Проверка каждые ${intervalMin} мин.`,
      '',
      statusLine,
      '',
      '⚠️ Уведомление придёт только при смене статуса (стало недоступно / снова доступно).',
      '⚠️ Мониторинг хранится в памяти бота и остановится при перезапуске.',
    ].join('\n'),
    { parse_mode: 'Markdown', ...monitorControlsKeyboard() },
  );
}

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitUrl', {});
  const chatId = ctx.chat.id;
  const hasActive = activeMonitors.has(chatId);

  const activeNote = hasActive
    ? `\n\n📡 Сейчас уже отслеживается: \`${activeMonitors.get(chatId).url}\`. Новый адрес заменит текущий мониторинг.`
    : '';

  await ctx.editMessageText(`${TITLE}\n\nПериодически отправляет HTTP-запрос к сайту и отслеживает изменение его доступности.\n\n✏️ Отправьте ссылку сайта для мониторинга:${activeNote}`, {
    parse_mode: 'Markdown',
    ...(hasActive ? monitorControlsKeyboard() : backOnly('network:home')),
  });
}

function intervalMenuKeyboard() {
  const rows = INTERVALS_MIN.map((min) => [Markup.button.callback(`каждую ${min} мин.`, `monitor:interval:${min}`)]);
  rows.push([Markup.button.callback('⬅ Назад', 'network:home')]);
  return Markup.inlineKeyboard(rows);
}

async function askForInterval(ctx, url) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitInterval', { url });
  await ctx.reply(`${TITLE}\n\nСайт: \`${url}\`\n\nКак часто проверять?`, {
    parse_mode: 'Markdown',
    ...intervalMenuKeyboard(),
  });
}

function registerActions(bot) {
  bot.action('network:tool:websiteMonitor', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });

  INTERVALS_MIN.forEach((min) => {
    bot.action(`monitor:interval:${min}`, async (ctx) => {
      await ctx.answerCbQuery();
      const awaiting = getAwaitingInput(ctx);
      const url = awaiting?.params?.url;
      if (!url) {
        await startFlow(ctx);
        return;
      }
      clearAwaitingInput(ctx);
      await startMonitoring(ctx, url, min);
    });
  });

  bot.action('monitor:stop', async (ctx) => {
    stopMonitor(ctx.chat.id);
    await ctx.answerCbQuery('Мониторинг остановлен');
    await ctx.editMessageText(`${TITLE}\n\n⏹ Мониторинг остановлен.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  });
}

async function handleTextInput(ctx, text) {
  const awaiting = getAwaitingInput(ctx);

  if (awaiting.step === 'awaitUrl') {
    let url;
    try {
      url = normalizeUrl(text);
    } catch (err) {
      await ctx.reply(`${TITLE}\n\n⚠️ Введите корректную ссылку.`, { parse_mode: 'Markdown', ...backOnly('network:home') });
      clearAwaitingInput(ctx);
      return;
    }
    await askForInterval(ctx, url.href);
  }
}

module.exports = { TOOL_NAME, TARGET_INPUT, registerActions, handleTextInput };
