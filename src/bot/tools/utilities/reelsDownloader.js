const fs = require('fs/promises');
const path = require('path');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { escapeMarkdown } = require('../network/common/textSafety');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { createWorkDir, cleanupWorkDir, formatBytes } = require('../../../utils/fileUtils');
const { runCommand, commandExists } = require('../media/common/commandRunner');

const TOOL_NAME = 'reelsDownloader';
const TITLE = '📲 *Instagram / YouTube*';
const BACK_TARGET = 'main:utilities';

// Instagram: reel / reels / p (пост с видео) / tv. YouTube: только Shorts - обычные ролики
// бот не качает, чтобы не упираться в лимит Telegram на размер файла.
const INSTAGRAM_URL_PATTERN = /(https?:\/\/(?:www\.)?instagram\.com\/(?:reels?|p|tv)\/[\w-]+[^\s]*)/i;
const SHORTS_URL_PATTERN = /(https?:\/\/(?:www\.|m\.)?youtube\.com\/shorts\/[\w-]+[^\s]*)/i;

const MAX_UPLOAD_SIZE_MB = 45; // с запасом от лимита Telegram Bot API на загрузку файла ботом (50 МБ)
const DOWNLOAD_TIMEOUT_MS = 90000;

class ReelsError extends Error {}

function extractUrl(text) {
  const value = String(text || '');
  const instagram = value.match(INSTAGRAM_URL_PATTERN);
  if (instagram) return { url: instagram[1], source: 'instagram' };
  const shorts = value.match(SHORTS_URL_PATTERN);
  if (shorts) return { url: shorts[1], source: 'youtube' };
  return null;
}

function isReelsLink(text) {
  return extractUrl(text) !== null;
}

/** Переводит типичные ошибки yt-dlp в понятные пользователю сообщения. */
function explainDownloadError(err, source) {
  const details = String(err?.message || '').toLowerCase();

  if (details.includes('max-filesize') || details.includes('larger than max')) {
    return new ReelsError(`Видео слишком большое для отправки в Telegram (лимит ${MAX_UPLOAD_SIZE_MB} МБ).`);
  }
  if (source === 'instagram' && /login|log in|rate-limit|rate limit|empty media response|cookies/.test(details)) {
    return new ReelsError('Instagram не отдал видео: оно закрыто, удалено или нужен вход в аккаунт. Попробуй другую публичную ссылку.');
  }
  if (/private|unavailable|not available|removed|deleted|404/.test(details)) {
    return new ReelsError('Видео недоступно: оно приватное, удалено или ограничено по региону.');
  }
  if (/age|sign in to confirm/.test(details)) {
    return new ReelsError('Видео нельзя скачать без входа в аккаунт (возрастное ограничение или защита от ботов)(Если ссылка на ютуб, то он пока не поддерживается).');
  }
  return new ReelsError('Не удалось скачать видео. Проверь ссылку и попробуй ещё раз позже.');
}

function buildArgs(url, workDir) {
  const args = [
    '--no-playlist',
    '--no-warnings',
    '--no-progress',
    '--socket-timeout', '15',
    '--max-filesize', `${MAX_UPLOAD_SIZE_MB}M`,
    // Готовый mp4 приоритетнее: Telegram проигрывает его без перекодирования.
    '-f', 'b[ext=mp4]/bv*[ext=mp4]+ba[ext=m4a]/b',
    '--merge-output-format', 'mp4',
    '--print', '%(title)s',
    '--no-simulate',
    '-o', path.join(workDir, 'video.%(ext)s'),
  ];

  // Для части Instagram-роликов нужны cookies залогиненного аккаунта (формат Netscape).
  if (process.env.YTDLP_COOKIES) {
    args.push('--cookies', process.env.YTDLP_COOKIES);
  }

  args.push(url);
  return args;
}

async function downloadVideo(url, source) {
  if (!(await commandExists('yt-dlp'))) {
    throw new ReelsError('Небольшие проблемки, подожди 20 секунд. Если видео не скачалось, попробуй позже. (Ошибка: yt-dlp не установлен на сервере.)');
  }

  const workDir = await createWorkDir();
  try {
    let stdout;
    try {
      ({ stdout } = await runCommand('yt-dlp', buildArgs(url, workDir), { timeoutMs: DOWNLOAD_TIMEOUT_MS }));
    } catch (err) {
      console.error('yt-dlp error:', err.message);
      throw explainDownloadError(err, source);
    }

    const files = await fs.readdir(workDir);
    const videoName = files.find((name) => name.startsWith('video.') && !name.endsWith('.part'));
    if (!videoName) throw new ReelsError('Видео не найдено. Возможно, оно слишком большое или недоступно.');

    const buffer = await fs.readFile(path.join(workDir, videoName));
    if (buffer.length > MAX_UPLOAD_SIZE_MB * 1024 * 1024) {
      throw new ReelsError(
        `Видео слишком большое для отправки в Telegram (${formatBytes(buffer.length)}, лимит ${MAX_UPLOAD_SIZE_MB} МБ).`,
      );
    }

    const title = String(stdout || '').split('\n')[0].trim();
    return { buffer, title };
  } finally {
    await cleanupWorkDir(workDir);
  }
}

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitUrl', {});
  await ctx.editMessageText(`${TITLE}\n\n✏️ Пришлите ссылку на Instagram Reels (или пост с видео) либо на YouTube Shorts/music/video:`, {
    parse_mode: 'Markdown',
    ...backOnly(BACK_TARGET),
  });
}

function registerActions(bot) {
  bot.action(`utilities:tool:${TOOL_NAME}`, async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  clearAwaitingInput(ctx);

  const found = extractUrl(text);
  if (!found) {
    await ctx.reply(`${TITLE}\n\n⚠️ Это не похоже на ссылку Instagram Reels или YouTube Shorts. Пришли полный URL видео.`, {
      parse_mode: 'Markdown',
      ...backOnly(BACK_TARGET),
    });
    return;
  }

  const processingMsg = await sendProcessingMessage(ctx, '⏳ Скачиваю видео...');

  try {
    const { buffer, title } = await downloadVideo(found.url, found.source);
    await deleteProcessingMessage(ctx, processingMsg);

    const caption = title ? `${TITLE}\n\n${escapeMarkdown(title.slice(0, 200))}` : TITLE;
    await ctx.replyWithVideo(
      { source: buffer, filename: `${found.source}-${Date.now()}.mp4` },
      { caption, parse_mode: 'Markdown', supports_streaming: true, ...backOnly(BACK_TARGET) },
    );
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMsg);
    console.error('Reels downloader error:', err);
    const message = err instanceof ReelsError ? err.message : 'Не удалось скачать видео. Проверьте ссылку и попробуйте ещё раз.';
    await ctx.reply(`${TITLE}\n\n❌ ${message}`, { parse_mode: 'Markdown', ...backOnly(BACK_TARGET) });
  }
}

module.exports = { TOOL_NAME, registerActions, handleTextInput, isReelsLink };
