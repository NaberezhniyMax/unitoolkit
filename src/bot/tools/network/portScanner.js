const net = require('net');
const { Markup } = require('telegraf');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../utils/session');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');

const TOOL_NAME = 'portScanner';
// Что принимает инструмент на шаге ввода адреса: проверка делается централизованно
// в textInputRouter (IP не попадёт в URL-инструмент и наоборот), а suggestFor задаёт,
// в какие подборки "что сделать с этим адресом" инструмент попадает.
const TARGET_INPUT = { steps: ['awaitHost'], accepts: ['ip', 'domain', 'url'], suggestFor: ['ip', 'domain'], inputMode: 'host' };
const TITLE = '🔌 *Port Scanner*';
const CONNECT_TIMEOUT_MS = 1000;
const CONCURRENCY = 25;
const MAX_PORTS_PER_SCAN = 100;

const COMMON_PORTS = [21, 22, 23, 25, 53, 80, 110, 143, 443, 587, 993, 995, 3306, 3389, 5432, 6379, 8080, 8443];

const PORT_NAMES = {
  21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 80: 'HTTP',
  110: 'POP3', 143: 'IMAP', 443: 'HTTPS', 587: 'SMTP (submission)', 993: 'IMAPS',
  995: 'POP3S', 3306: 'MySQL', 3389: 'RDP', 5432: 'PostgreSQL', 6379: 'Redis',
  8080: 'HTTP-alt', 8443: 'HTTPS-alt',
};

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitHost', {});
  await ctx.editMessageText(
    `${TITLE}\n\nПроверяет TCP-порты хоста и определяет, какие из них принимают соединения.\n\n✏️ Отправьте домен или IP-адрес хоста для сканирования:`,
    { parse_mode: 'Markdown', ...backOnly('network:home') },
  );
}

function cleanHost(text) {
  return String(text || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
}

function portsMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('⭐ Популярные порты', 'portscan:preset:common')],
    [Markup.button.callback('✏️ Указать свои', 'portscan:preset:custom')],
    [Markup.button.callback('⬅ Назад', 'network:home')],
  ]);
}

async function askForPorts(ctx, host) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitPortsChoice', { host });
  await ctx.reply(
    `${TITLE}\n\nХост: \`${host}\`\n\nКакие порты проверить?`,
    { parse_mode: 'Markdown', ...portsMenuKeyboard() },
  );
}

async function askForCustomPorts(ctx, host) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitCustomPorts', { host });
  await ctx.editMessageText(
    `${TITLE}\n\nХост: \`${host}\`\n\n✏️ Отправьте порты через запятую (\`22,80,443\`) или диапазон (\`1-100\`). Максимум ${MAX_PORTS_PER_SCAN} портов за раз.`,
    { parse_mode: 'Markdown', ...backOnly('network:home') },
  );
}

function parsePortsInput(text) {
  const trimmed = String(text || '').trim();
  const rangeMatch = trimmed.match(/^(\d{1,5})\s*-\s*(\d{1,5})$/);

  if (rangeMatch) {
    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    if (start < 1 || end > 65535 || start > end) return null;
    const ports = [];
    for (let p = start; p <= end; p += 1) ports.push(p);
    return ports;
  }

  const parts = trimmed.split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const ports = parts.map(Number);
  if (ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)) return null;
  return ports;
}

function checkPort(host, port) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let resolved = false;

    const finish = (isOpen) => {
      if (resolved) return;
      resolved = true;
      socket.destroy();
      resolve(isOpen);
    };

    socket.setTimeout(CONNECT_TIMEOUT_MS);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, host);
  });
}

async function scanPorts(host, ports) {
  const openPorts = [];
  for (let i = 0; i < ports.length; i += CONCURRENCY) {
    const batch = ports.slice(i, i + CONCURRENCY);
    // eslint-disable-next-line no-await-in-loop
    const results = await Promise.all(batch.map((port) => checkPort(host, port)));
    batch.forEach((port, idx) => {
      if (results[idx]) openPorts.push(port);
    });
  }
  return openPorts;
}

async function runScan(ctx, host, ports) {
  const processingMsg = await sendProcessingMessage(ctx, `⏳ Сканирую ${ports.length} порт(ов) на ${host}...`);

  try {
    const openPorts = await scanPorts(host, ports);
    await deleteProcessingMessage(ctx, processingMsg);

    if (!openPorts.length) {
      await ctx.reply(`${TITLE}\n\n✅ Хост: \`${host}\`\n\nПроверено портов: ${ports.length}\nОткрытых портов не найдено (или хост блокирует соединения).`, {
        parse_mode: 'Markdown',
        ...backOnly('network:home'),
      });
      return;
    }

    const list = openPorts
      .map((port) => `🟢 \`${port}\`${PORT_NAMES[port] ? ` — ${PORT_NAMES[port]}` : ''}`)
      .join('\n');

    await ctx.reply(`${TITLE}\n\n✅ Хост: \`${host}\`\n\nПроверено портов: ${ports.length}\nОткрыто: ${openPorts.length}\n\n${list}`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMsg);
    console.error('portScanner error:', err);
    await ctx.reply(`${TITLE}\n\n⚠️ Не удалось выполнить сканирование.`, { parse_mode: 'Markdown', ...backOnly('network:home') });
  }
}

function registerActions(bot) {
  bot.action('network:tool:portScanner', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });

  bot.action('portscan:preset:common', async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    const host = awaiting?.params?.host;
    if (!host) {
      await startFlow(ctx);
      return;
    }
    clearAwaitingInput(ctx);
    await runScan(ctx, host, COMMON_PORTS);
  });

  bot.action('portscan:preset:custom', async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    const host = awaiting?.params?.host;
    if (!host) {
      await startFlow(ctx);
      return;
    }
    await askForCustomPorts(ctx, host);
  });
}

async function handleTextInput(ctx, text) {
  const awaiting = getAwaitingInput(ctx);

  if (awaiting.step === 'awaitHost') {
    const host = cleanHost(text);
    if (!host) {
      clearAwaitingInput(ctx);
      await ctx.reply(`${TITLE}\n\n⚠️ Введите корректный хост.`, { parse_mode: 'Markdown', ...backOnly('network:home') });
      return;
    }
    await askForPorts(ctx, host);
    return;
  }

  if (awaiting.step === 'awaitCustomPorts') {
    const { host } = awaiting.params;
    const ports = parsePortsInput(text);

    if (!ports) {
      await ctx.reply(`${TITLE}\n\n⚠️ Некорректный формат. Пример: \`22,80,443\` или \`1-100\`.`, {
        parse_mode: 'Markdown',
        ...backOnly('network:home'),
      });
      return;
    }

    if (ports.length > MAX_PORTS_PER_SCAN) {
      await ctx.reply(`${TITLE}\n\n⚠️ Слишком много портов за раз (максимум ${MAX_PORTS_PER_SCAN}).`, {
        parse_mode: 'Markdown',
        ...backOnly('network:home'),
      });
      return;
    }

    clearAwaitingInput(ctx);
    await runScan(ctx, host, ports);
  }
}

module.exports = { TOOL_NAME, TARGET_INPUT, registerActions, handleTextInput };
