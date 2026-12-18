const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { normalizeUrl, requestWithRedirects } = require('./common/httpClient');
const virustotal = require('../../../services/virustotal');

const TOOL_NAME = 'urlAnalyser';
// Что принимает инструмент на шаге ввода адреса: проверка делается централизованно
// в textInputRouter (IP не попадёт в URL-инструмент и наоборот), а suggestFor задаёт,
// в какие подборки "что сделать с этим адресом" инструмент попадает.
const TARGET_INPUT = { steps: ['awaitUrl'], accepts: ['url', 'domain'], suggestFor: ['url', 'domain'], inputMode: 'raw' };
const TITLE = '🔗 *URL Analyser*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitUrl', {});
  await ctx.editMessageText(`${TITLE}\n\nРазбирает структуру URL и дополнительно проверяет доступность конечного адреса.\n\n✏️ Отправьте ссылку для анализа:`, {
    parse_mode: 'Markdown',
    ...backOnly('network:home'),
  });
}

/** Блок «Репутация (VirusTotal)». Без ключа API молчит; при сбое VirusTotal - короткая заметка, остальной разбор не страдает. */
async function reputationText(href) {
  if (!virustotal.isConfigured()) return '';
  try {
    const r = await virustotal.scanUrl(href);
    if (r.pending) return `\n*Репутация (VirusTotal):*\n⏳ Анализ ещё идёт. [Открыть отчёт](${r.link})`;
    const { malicious, suspicious, harmless, undetected } = r.stats;
    const total = malicious + suspicious + harmless + undetected;
    const icon = malicious ? '🚨' : suspicious ? '⚠️' : '✅';
    const lines = ['', '*Репутация (VirusTotal):*', `${icon} Опасной считают: ${malicious} из ${total}, подозрительной: ${suspicious}`];
    r.flagged.forEach((f) => lines.push(`  • ${escapeMarkdown(f.engine)}: ${escapeMarkdown(f.result || f.category)}`));
    lines.push(`[Полный отчёт](${r.link})`);
    return lines.join('\n');
  } catch (err) {
    return `\n*Репутация (VirusTotal):*\n⚠️ ${escapeMarkdown(err instanceof virustotal.VtError ? err.message : 'Не удалось получить репутацию.')}`;
  }
}

function escapeMarkdown(value) {
  return String(value).replace(/([_*`[\]])/g, '\\$1');
}

function describeUrl(url) {
  const params = [...url.searchParams.entries()];
  const isIdn = url.hostname.startsWith('xn--') || /[^\x00-\x7F]/.test(url.hostname);

  const lines = [
    `*Протокол:* ${url.protocol.replace(':', '')}`,
    `*Хост:* \`${url.hostname}\``,
    `*Порт:* ${url.port || (url.protocol === 'https:' ? '443 (по умолчанию)' : '80 (по умолчанию)')}`,
    `*Путь:* \`${url.pathname || '/'}\``,
  ];

  if (params.length) {
    lines.push(`*Query-параметры (${params.length}):*`);
    params.slice(0, 15).forEach(([key, value]) => {
      lines.push(`  • \`${key}\` = \`${value}\``);
    });
  }

  if (url.hash) lines.push(`*Фрагмент:* \`${url.hash}\``);
  if (isIdn) lines.push('*IDN:* да, хост содержит punycode/не-ASCII символы');

  return lines.join('\n');
}

async function showResult(ctx, rawUrl) {
  const url = normalizeUrl(rawUrl);
  const staticText = describeUrl(url);

  const reputationPromise = reputationText(url.href); // идёт параллельно с проверкой доступности
  let liveText;
  try {
    const result = await requestWithRedirects(url.href, { method: 'GET' });
    liveText = [
      '',
      '*Проверка доступности:*',
      `✅ ${result.statusCode} ${escapeMarkdown(result.statusMessage)} · ${result.timeMs} мс`,
      result.redirectChain.length ? `Редиректов: ${result.redirectChain.length} → финальный URL: \`${result.finalUrl}\`` : null,
      result.headers['content-type'] ? `Content-Type: \`${result.headers['content-type']}\`` : null,
      result.headers.server ? `Server: \`${result.headers.server}\`` : null,
    ].filter(Boolean).join('\n');
  } catch (err) {
    liveText = '\n*Проверка доступности:*\n❌ сайт недоступен или не отвечает вовремя';
  }

  const reputation = await reputationPromise;
  await ctx.reply(`${TITLE}\n\n${staticText}\n${liveText}\n${reputation}`.slice(0, 3900), {
    disable_web_page_preview: true,
    parse_mode: 'Markdown',
    ...backOnly('network:home'),
  });
}

function registerActions(bot) {
  bot.action('network:tool:urlAnalyser', async (ctx) => {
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

  const processingMsg = await sendProcessingMessage(ctx, '⏳ Анализирую ссылку...');

  try {
    await showResult(ctx, normalized.href);
  } catch (err) {
    console.error('urlAnalyser error:', err);
    await ctx.reply(`${TITLE}\n\n⚠️ Не удалось разобрать ссылку.`, { parse_mode: 'Markdown', ...backOnly('network:home') });
  } finally {
    await deleteProcessingMessage(ctx, processingMsg);
  }
}

module.exports = { TOOL_NAME, TARGET_INPUT, registerActions, handleTextInput };
