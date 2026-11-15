const { Markup } = require('telegraf');
const { countOperation } = require('../../../utils/operations');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { escapeMarkdown } = require('../network/common/textSafety');
const { setAwaitingInput, clearAwaitingInput, getUserSettings } = require('../../../utils/session');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { formatBytes } = require('../../../utils/fileUtils');

const TOOL_NAME = 'tiktokDownloader';
const TITLE = '🎵 *TikTok Downloader*';
const TIKTOK_URL_PATTERN = /(https?:\/\/(?:www\.|vt\.|vm\.|m\.)?tiktok\.com\/\S+)/i;
const MAX_UPLOAD_SIZE_MB = 45; // с запасом от лимита Telegram Bot API на загрузку файла ботом (50 МБ)
const FETCH_TIMEOUT_MS = 15000;

// Заголовки нужны, потому что CDN TikTok отдаёт видео только запросам, похожим на
// браузерные (иначе может ответить 403 даже на прямую ссылку из API).
const DOWNLOAD_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  Referer: 'https://www.tiktok.com/',
};

class TikTokError extends Error {}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Основной источник — tikwm.com, бесплатный API без ключа, обычно отдаёт видео без вотемарка. */
async function resolveViaTikwm(pageUrl) {
  const apiUrl = `https://www.tikwm.com/api/?url=${encodeURIComponent(pageUrl)}&hd=1`;
  const response = await fetchWithTimeout(apiUrl);
  if (!response.ok) throw new TikTokError(`tikwm HTTP ${response.status}`);

  const json = await response.json();
  const data = json?.data;
  const videoUrl = data?.hdplay || data?.play;
  if (json?.code !== 0 || !videoUrl) {
    throw new TikTokError(json?.msg || 'tikwm не вернул ссылку на видео');
  }

  return { videoUrl, title: data?.title || '' };
}

/** Резервный источник — tiklydown, если основной недоступен или не нашёл видео. */
async function resolveViaTiklydown(pageUrl) {
  const apiUrl = `https://api.tiklydown.eu.org/api/download?url=${encodeURIComponent(pageUrl)}`;
  const response = await fetchWithTimeout(apiUrl);
  if (!response.ok) throw new TikTokError(`tiklydown HTTP ${response.status}`);

  const json = await response.json();
  // Разные версии API отдают структуру то напрямую, то во вложенном поле result/data —
  // проверяем оба варианта, чтобы фолбэк не сломался из-за незначительных изменений формата.
  const root = json?.video ? json : json?.result || json?.data || {};
  const videoUrl = root?.video?.noWatermark || root?.video?.watermark || root?.video?.play_url;
  if (!videoUrl) {
    throw new TikTokError(json?.message || 'tiklydown не вернул ссылку на видео');
  }

  return { videoUrl, title: root?.title || '' };
}

async function resolveVideo(pageUrl) {
  try {
    return await resolveViaTikwm(pageUrl);
  } catch (primaryErr) {
    try {
      return await resolveViaTiklydown(pageUrl);
    } catch (fallbackErr) {
      throw new TikTokError('Не отвечают сервисы для скачивания, ни основной не запасной(. Попробуй позже. Или проверь ссылку');
    }
  }
}

async function downloadVideoBuffer(videoUrl) {
  const response = await fetchWithTimeout(videoUrl, { headers: DOWNLOAD_HEADERS });
  if (!response.ok) throw new TikTokError(`Не удалось скачать видео (HTTP ${response.status}).`);

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_UPLOAD_SIZE_MB * 1024 * 1024) {
    throw new TikTokError(
      `Видео слишком большое для отправки в Telegram (${formatBytes(buffer.length)}, лимит ${MAX_UPLOAD_SIZE_MB} МБ).`,
    );
  }

  return buffer;
}

/** Скачивает видео по ссылке на страницу TikTok. Общая точка для бота и Mini App. */
async function fetchTikTokVideo(pageUrl) {
  const { videoUrl, title } = await resolveVideo(pageUrl);
  const buffer = await downloadVideoBuffer(videoUrl);
  return { buffer, title };
}

function extractTikTokUrl(text) {
  const match = String(text || '').trim().match(TIKTOK_URL_PATTERN);
  return match ? match[1] : null;
}

// ---------- настройка "Без описания" ----------

// Видео, отправленное только что: если пользователь сразу переключил настройку, то присылаем
// то же видео ещё раз уже с новым вариантом подписи - заново качать его не нужно.
const RECENT_VIDEO_TTL_MS = 20 * 1000;
const recentVideos = new Map(); // userId -> { buffer, title, at, timer }

function rememberVideo(userId, buffer, title) {
  const previous = recentVideos.get(userId);
  if (previous) clearTimeout(previous.timer);
  const timer = setTimeout(() => recentVideos.delete(userId), RECENT_VIDEO_TTL_MS);
  timer.unref?.();
  recentVideos.set(userId, { buffer, title, at: Date.now(), timer });
}

function takeRecentVideo(userId) {
  const entry = recentVideos.get(userId);
  if (!entry || Date.now() - entry.at > RECENT_VIDEO_TTL_MS) return null;
  return entry;
}

const isNoDesc = (ctx) => Boolean(getUserSettings(ctx).tiktokNoDesc);

function tiktokKeyboard(ctx) {
  return Markup.inlineKeyboard([
    [Markup.button.callback(`${isNoDesc(ctx) ? '☑' : '☐'} Без описания`, 'utilities:tiktok:nodesc')],
    [Markup.button.callback('⬅ Назад', 'main:utilities')],
  ]);
}

function buildCaption(ctx, title) {
  if (isNoDesc(ctx)) return null; // без описания - чистое видео, без подписи вообще
  return title ? `${TITLE}\n\n ${escapeMarkdown(title.slice(0, 200))}\n\nПоделиться 👉 Telegram 👉 Toolkit` : TITLE;
}

async function sendVideo(ctx, buffer, title) {
  const caption = buildCaption(ctx, title);
  await ctx.replyWithVideo(
    { source: buffer, filename: `tiktok-${Date.now()}.mp4` },
    { ...(caption ? { caption, parse_mode: 'Markdown' } : {}), ...tiktokKeyboard(ctx) },
  );
}

async function toggleNoDesc(ctx) {
  const settings = getUserSettings(ctx);
  settings.tiktokNoDesc = !settings.tiktokNoDesc;
  const recent = takeRecentVideo(ctx.from.id);

  await ctx.answerCbQuery(settings.tiktokNoDesc ? 'Видео будут приходить без описания' : 'Описание снова включено');
  // Обновляем галочку на сообщении, по которому нажали.
  await ctx.editMessageReplyMarkup(tiktokKeyboard(ctx).reply_markup).catch(() => {});

  if (recent) {
    // Видео отправлено меньше 20 секунд назад: присылаем его же в новом варианте.
    try {
      await sendVideo(ctx, recent.buffer, recent.title);
    } catch (err) {
      console.error('TikTok resend error:', err);
      await ctx.reply('❌ Не удалось отправить видео повторно. Пришлите ссылку ещё раз.');
    }
  }
}

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitUrl', {});
  await ctx.editMessageText(`${TITLE}\n\n✏️ Пришлите ссылку на видео TikTok:`, {
    parse_mode: 'Markdown',
    ...tiktokKeyboard(ctx),
  });
}

function registerActions(bot) {
  bot.action('utilities:tool:tiktokDownloader', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });

  bot.action('utilities:tiktok:nodesc', toggleNoDesc);
}

async function handleTextInput(ctx, text) {
  clearAwaitingInput(ctx);

  const match = String(text || '').trim().match(TIKTOK_URL_PATTERN);
  if (!match) {
    await ctx.reply(`${TITLE}\n\n⚠️ Это не похоже на ссылку TikTok. Пришли полный URL видео. Или нажми: Поделиться -> Telegram -> Toolkit`, {
      parse_mode: 'Markdown',
      ...backOnly('main:utilities'),
    });
    return;
  }

  const pageUrl = match[1];
  const processingMsg = await sendProcessingMessage(ctx, '⏳ Ищу видео без водяного знака...');

  try {
    const { buffer, title } = await fetchTikTokVideo(pageUrl);

    await deleteProcessingMessage(ctx, processingMsg);

    await sendVideo(ctx, buffer, title);
    rememberVideo(ctx.from.id, buffer, title);
    countOperation(ctx);
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMsg);
    console.error('TikTok downloader error:', err);
    const message = err instanceof TikTokError ? err.message : 'Не удалось скачать видео. Проверьте ссылку и попробуйте ещё раз.';
    await ctx.reply(`${TITLE}\n\n❌ ${message}`, { parse_mode: 'Markdown', ...backOnly('main:utilities') });
  }
}

function isTikTokLink(text) {
  return TIKTOK_URL_PATTERN.test(String(text || ''));
}

module.exports = { TOOL_NAME, registerActions, handleTextInput, isTikTokLink, fetchTikTokVideo, extractTikTokUrl, TikTokError };
