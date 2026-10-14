const os = require('os');
const { spawn } = require('child_process');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { ToolUnavailableError } = require('../../../utils/systemTools');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');

const TOOL_NAME = 'traceroute';
// Что принимает инструмент на шаге ввода адреса: проверка делается централизованно
// в textInputRouter (IP не попадёт в URL-инструмент и наоборот), а suggestFor задаёт,
// в какие подборки "что сделать с этим адресом" инструмент попадает.
const TARGET_INPUT = { steps: ['awaitHost'], accepts: ['ip', 'domain', 'url'], suggestFor: ['ip', 'domain'], inputMode: 'host' };
const TITLE = '🛰 *Traceroute*';
const BINARY = os.platform() === 'win32' ? 'tracert' : 'traceroute';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitHost', {});
  await ctx.editMessageText(
    `${TITLE}\n\nПоследовательно определяет сетевые узлы на пути от сервера бота до указанного хоста.\nБуквально путь отсюда до сервера ссылки\n\n✏️ Отправьте домен или IP-адрес:`,
    { parse_mode: 'Markdown', ...backOnly('network:home') },
  );
}

function cleanHost(text) {
  return String(text || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
}

function buildArgs(host) {
  if (os.platform() === 'win32') return ['-h', '15', host];
  return ['-m', '15', '-w', '2', host];
}

/**
 * Как и в ping.js, ненулевой код завершения не обязательно означает ошибку —
 * traceroute часто "не долетает" до конечного узла (звёздочки в конце), но вывод
 * до этого момента всё равно полезен пользователю.
 */
function runTraceroute(host) {
  return new Promise((resolve, reject) => {
    const child = spawn(BINARY, buildArgs(host));
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

    child.on('error', (err) => {
      if (err.code === 'ENOENT') reject(new ToolUnavailableError(BINARY));
      else reject(err);
    });

    child.on('close', () => {
      const output = (stdout || stderr).trim();
      if (!output) reject(new Error('empty traceroute output'));
      else resolve(output);
    });
  });
}

function registerActions(bot) {
  bot.action('network:tool:traceroute', async (ctx) => {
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

  const processingMsg = await sendProcessingMessage(ctx, `⏳ Трассирую путь до ${host}, это может занять до 30 секунд...`);

  try {
    const output = await runTraceroute(host);
    await deleteProcessingMessage(ctx, processingMsg);
    await ctx.reply(`${TITLE}\n\n✅ Путь до \`${host}\`:\n\n\`\`\`\n${output.slice(0, 3500)}\n\`\`\``, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMsg);
    if (err instanceof ToolUnavailableError) {
      await ctx.reply(
        `${TITLE}\n\n⚠️ Traceroute временно недоступен: на сервере не установлена утилита \`${BINARY}\`.`,
        { parse_mode: 'Markdown', ...backOnly('network:home') },
      );
      return;
    }
    await ctx.reply(`${TITLE}\n\n❌ Не удалось построить маршрут до \`${host}\`.`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  }
}

module.exports = { TOOL_NAME, TARGET_INPUT, registerActions, handleTextInput };
