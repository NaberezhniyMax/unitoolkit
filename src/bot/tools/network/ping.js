const os = require('os');
const { spawn } = require('child_process');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { ToolUnavailableError } = require('../../../utils/systemTools');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');

const TOOL_NAME = 'ping';
// Что принимает инструмент на шаге ввода адреса: проверка делается централизованно
// в textInputRouter (IP не попадёт в URL-инструмент и наоборот), а suggestFor задаёт,
// в какие подборки "что сделать с этим адресом" инструмент попадает.
const TARGET_INPUT = { steps: ['awaitHost'], accepts: ['ip', 'domain', 'url'], suggestFor: ['ip', 'domain'], inputMode: 'host' };
const TITLE = '📶 *Ping*';
const PING_COUNT = 4;

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitHost', {});
  await ctx.editMessageText(`${TITLE}\n\nПроверяет доступность хоста и измеряет время прохождения сетевого запроса и ответа.\n\n✏️ Отправьте домен или IP-адрес для проверки (например, \`google.com\`):`, {
    parse_mode: 'Markdown',
    ...backOnly('network:home'),
  });
}

function cleanHost(text) {
  return String(text || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
}

function buildPingArgs(host) {
  // На Windows -n задаёт число пакетов, на Linux/macOS -c; таймаут одного пакета — секунда.
  if (os.platform() === 'win32') {
    return ['-n', String(PING_COUNT), host];
  }
  return ['-c', String(PING_COUNT), '-W', '2', host];
}

/**
 * Запускает системный ping напрямую (а не через runBinary), потому что ненулевой код
 * завершения (нет ответа, частичная потеря пакетов) — это ВАЛИДНЫЙ результат с полезным
 * выводом, а не ошибка выполнения команды. Ошибкой считаем только отсутствие бинарника.
 */
function runPing(host) {
  return new Promise((resolve, reject) => {
    const child = spawn('ping', buildPingArgs(host));
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

    child.on('error', (err) => {
      if (err.code === 'ENOENT') reject(new ToolUnavailableError('ping'));
      else reject(err);
    });

    child.on('close', () => {
      resolve((stdout || stderr).trim());
    });
  });
}

function registerActions(bot) {
  bot.action('network:tool:ping', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  const host = cleanHost(text);
  clearAwaitingInput(ctx);

  if (!host) {
    await ctx.reply(`${TITLE}\n\n⚠️ Введите корректный хост.`, { parse_mode: 'Markdown', ...backOnly('network:home') });
    return;
  }

  const processingMsg = await sendProcessingMessage(ctx, `⏳ Пингую ${host}...`);

  try {
    const output = await runPing(host);
    await deleteProcessingMessage(ctx, processingMsg);
    await ctx.reply(`${TITLE}\n\n✅ Хост: \`${host}\`\n\n\`\`\`\n${output.slice(0, 3500)}\n\`\`\``, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMsg);
    if (err instanceof ToolUnavailableError) {
      await ctx.reply(`${TITLE}\n\n⚠️ Ping временно недоступен: на сервере не установлена утилита \`ping\`.`, {
        parse_mode: 'Markdown',
        ...backOnly('network:home'),
      });
      return;
    }
    await ctx.reply(`${TITLE}\n\n❌ Хост \`${host}\` недоступен или не отвечает.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  }
}

module.exports = { TOOL_NAME, TARGET_INPUT, registerActions, handleTextInput };
