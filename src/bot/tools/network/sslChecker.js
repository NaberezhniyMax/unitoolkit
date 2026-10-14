const tls = require('tls');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { escapeMarkdown } = require('./common/textSafety');

const TOOL_NAME = 'sslChecker';
// Что принимает инструмент на шаге ввода адреса: проверка делается централизованно
// в textInputRouter (IP не попадёт в URL-инструмент и наоборот), а suggestFor задаёт,
// в какие подборки "что сделать с этим адресом" инструмент попадает.
const TARGET_INPUT = { steps: ['awaitHost'], accepts: ['domain', 'url'], suggestFor: ['domain', 'url'], inputMode: 'host' };
const TITLE = '🔐 *SSL Checker*';
const CONNECT_TIMEOUT_MS = 7000;

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitHost', {});
  await ctx.editMessageText(`${TITLE}\n\nУстанавливает TLS-соединение с сервером и проверяет его сертификат и срок действия.\n\n✏️ Отправьте домен для проверки SSL-сертификата (например, \`example.com\`):`, {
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

function getCertificate(host, port = 443) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      {
        host,
        port,
        servername: host,
        rejectUnauthorized: false,
        timeout: CONNECT_TIMEOUT_MS,
      },
      () => {
        const cert = socket.getPeerCertificate(false);
        const result = {
          cert,
          authorized: socket.authorized,
          authorizationError: socket.authorizationError,
          protocol: socket.getProtocol(),
        };
        socket.end();
        resolve(result);
      },
    );

    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('timeout'));
    });

    socket.on('error', (err) => {
      reject(err);
    });
  });
}

function formatSubject(subjectOrIssuer) {
  if (!subjectOrIssuer) return 'неизвестно';
  return subjectOrIssuer.CN || Object.values(subjectOrIssuer).join(', ') || 'неизвестно';
}

async function showResult(ctx, host) {
  const { cert, authorized, authorizationError, protocol } = await getCertificate(host);

  if (!cert || !Object.keys(cert).length) {
    throw new Error('empty certificate');
  }

  const validFrom = new Date(cert.valid_from);
  const validTo = new Date(cert.valid_to);
  const now = new Date();
  const daysLeft = Math.ceil((validTo - now) / (1000 * 60 * 60 * 24));

  let statusLine;
  if (validTo < now) {
    statusLine = '❌ Сертификат просрочен';
  } else if (!authorized) {
    statusLine = `⚠️ Сертификат недействителен (${escapeMarkdown(authorizationError) || 'ошибка проверки'})`;
  } else if (daysLeft <= 14) {
    statusLine = `⚠️ Действителен, но истекает через ${daysLeft} дн.`;
  } else {
    statusLine = '✅ Сертификат действителен';
  }

  const lines = [
    `Хост: \`${host}\``,
    statusLine,
    '',
    `*Domain (CN):* ${escapeMarkdown(formatSubject(cert.subject))}`,
    `*Издатель:* ${escapeMarkdown(formatSubject(cert.issuer))}`,
    `*Действителен с:* ${validFrom.toISOString().slice(0, 10)}`,
    `*Действителен до:* ${validTo.toISOString().slice(0, 10)}`,
    `*Протокол:* ${protocol || 'неизвестно'}`,
  ];

  if (cert.subjectaltname) {
    const altNames = escapeMarkdown(cert.subjectaltname.split(', ').slice(0, 10).join(', '));
    lines.push(`*Alt names:* ${altNames}`);
  }

  await ctx.reply(`${TITLE}\n\n${lines.join('\n')}`, { parse_mode: 'Markdown', ...backOnly('network:home') });
}

function registerActions(bot) {
  bot.action('network:tool:sslChecker', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  const host = cleanHost(text);
  clearAwaitingInput(ctx);

  if (!host) {
    await ctx.reply(`${TITLE}\n\n⚠️ Введите корректный домен.`, { parse_mode: 'Markdown', ...backOnly('network:home') });
    return;
  }

  const processingMsg = await sendProcessingMessage(ctx, `⏳ Проверяю сертификат ${host}...`);

  try {
    await showResult(ctx, host);
    await deleteProcessingMessage(ctx, processingMsg);
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMsg);
    await ctx.reply(`${TITLE}\n\n❌ Не удалось получить сертификат для \`${host}\`. Проверьте, что домен поддерживает HTTPS (порт 443).`, {
      parse_mode: 'Markdown',
      ...backOnly('network:home'),
    });
  }
}

module.exports = { TOOL_NAME, TARGET_INPUT, registerActions, handleTextInput };
