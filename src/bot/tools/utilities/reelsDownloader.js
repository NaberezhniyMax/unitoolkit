const fs = require('fs/promises');
const { isAdminCtx } = require('../../../utils/admins');
const path = require('path');
const { Markup } = require('telegraf');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { countOperation } = require('../../../utils/operations');
const { escapeMarkdown } = require('../network/common/textSafety');
const { setAwaitingInput, clearAwaitingInput, ensureToolkitSession } = require('../../../utils/session');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { createWorkDir, cleanupWorkDir, formatBytes } = require('../../../utils/fileUtils');
const { runCommand, commandExists } = require('../media/common/commandRunner');
const {
  LIMITS,
  TIMEOUTS,
  DownloaderError,
  buildBaseArgs,
  classifyError,
  fetchInfo,
  chooseVideoFormat,
  chooseAudioBitrate,
} = require('./common/ytdlp');
const { buildDiagnosticsReport } = require('./common/ytdlpDiagnostics');

const TOOL_NAME = 'reelsDownloader';
const TITLE = '📲 *Instagram / YouTube*';
const BACK_TARGET = 'main:utilities';
const MB = 1024 * 1024;
const PENDING_TTL_MS = 10 * 60 * 1000; // сколько живёт выбор "видео или музыка" после присланной ссылки

// Порядок важен: более специфичные ссылки проверяются раньше обычного youtube.com/watch.
const INSTAGRAM_URL_PATTERN = /(https?:\/\/(?:www\.)?instagram\.com\/(?:reels?|p|tv)\/[\w-]+[^\s]*)/i;
const SHORTS_URL_PATTERN = /(https?:\/\/(?:www\.|m\.)?youtube\.com\/shorts\/[\w-]+[^\s]*)/i;
const MUSIC_URL_PATTERN = /(https?:\/\/music\.youtube\.com\/watch\?[^\s]*v=[\w-]+[^\s]*)/i;
const YOUTUBE_URL_PATTERN = /(https?:\/\/(?:(?:www\.|m\.)?youtube\.com\/watch\?[^\s]*v=[\w-]+[^\s]*|youtu\.be\/[\w-]+[^\s]*))/i;

const URL_KINDS = [
  ['instagram', INSTAGRAM_URL_PATTERN],
  ['short', SHORTS_URL_PATTERN],
  ['music', MUSIC_URL_PATTERN],
  ['youtube', YOUTUBE_URL_PATTERN],
];

const busyChats = new Set(); // защита от повторного нажатия кнопки, пока идёт загрузка

/** @returns {{ url: string, kind: 'instagram'|'short'|'music'|'youtube' }|null} */
function extractUrl(text) {
  const value = String(text || '');
  for (const [kind, pattern] of URL_KINDS) {
    const match = value.match(pattern);
    if (match) return { url: match[1], kind };
  }
  return null;
}

function isReelsLink(text) {
  return extractUrl(text) !== null;
}

function isAdmin(ctx) {
  return isAdminCtx(ctx);
}

// ---------- загрузка ----------

async function ensureYtdlp() {
  if (!(await commandExists('yt-dlp'))) {
    throw new DownloaderError('Загрузчик не настроен на сервере. Сообщите администратору.', {
      code: 'not-installed',
      hint: 'Не найден yt-dlp: установите и/или задайте YTDLP_PATH. См. docs/DOWNLOADER_SETUP.md.',
    });
  }
}

async function ensureFfmpeg() {
  if (!(await commandExists('ffmpeg'))) {
    throw new DownloaderError('На сервере не установлен ffmpeg, поэтому это скачать не получится. Сообщите дебилу разрабу, который не установил ffmpeg.', {
      code: 'not-installed',
    });
  }
}

async function findOutputFile(workDir, prefix) {
  const files = await fs.readdir(workDir);
  const name = files.find((item) => item.startsWith(`${prefix}.`) && !item.endsWith('.part'));
  if (!name) throw new DownloaderError('Файл не получен. Возможно, видео слишком большое или недоступно.', { code: 'too-large' });
  return path.join(workDir, name);
}

async function readLimited(filePath, limitMb) {
  const buffer = await fs.readFile(filePath);
  if (buffer.length > limitMb * MB) {
    throw new DownloaderError(
      `Файл получился больше лимита (${formatBytes(buffer.length)}, лимит ${limitMb} МБ).`,
      { code: 'too-large' },
    );
  }
  return buffer;
}

/** Instagram Reels и YouTube Shorts: один запуск yt-dlp, готовый mp4 приоритетнее. */
async function downloadQuickVideo(url) {
  await ensureYtdlp();
  const workDir = await createWorkDir();
  try {
    const baseArgs = await buildBaseArgs(workDir);
    const args = [
      ...baseArgs,
      '--max-filesize', `${LIMITS.shortMb}M`,
      '-f', 'b[ext=mp4]/bv*[ext=mp4]+ba[ext=m4a]/b',
      '--merge-output-format', 'mp4',
      '--print', '%(title)s',
      '--no-simulate',
      '-o', path.join(workDir, 'video.%(ext)s'),
      url,
    ];
    let stdout;
    try {
      ({ stdout } = await runCommand('yt-dlp', args, { timeoutMs: TIMEOUTS.shortMs }));
    } catch (err) {
      console.error('yt-dlp error:', err.message);
      throw classifyError(err, LIMITS.shortMb);
    }
    const buffer = await readLimited(await findOutputFile(workDir, 'video'), LIMITS.shortMb);
    return { buffer, title: String(stdout || '').split('\n')[0].trim() };
  } finally {
    await cleanupWorkDir(workDir);
  }
}

/** Обычное YouTube-видео: берём лучшее качество, которое помещается в LIMITS.videoMb. */
async function downloadYoutubeVideo(url, opts = {}) {
  const limitMb = opts.limitMb || LIMITS.videoMb;
  const maxHeight = Number(opts.maxHeight) || 0;
  await ensureYtdlp();
  const workDir = await createWorkDir();
  try {
    const baseArgs = await buildBaseArgs(workDir);
    const info = await fetchInfo(url, baseArgs);
    if (info.is_live || info.live_status === 'is_live') {
      throw new DownloaderError('Прямые трансляции скачать нельзя.', { code: 'unavailable' });
    }

    const { best, smallestBytes } = chooseVideoFormat(info, limitMb * MB, maxHeight);
    if (!best) {
      const reason = smallestBytes
        ? `Видео не помещается в ${limitMb} МБ даже в качестве ${maxHeight ? `${maxHeight}p и ниже` : 'минимальном'} (около ${formatBytes(smallestBytes)}). Выберите качество пониже, видео покороче или скачайте только музыку.`
        : 'Для этого видео не нашлось подходящего формата.';
      throw new DownloaderError(reason, {
        code: smallestBytes ? 'too-large' : 'format',
        hint: smallestBytes ? '' : 'Нет H.264/AAC-форматов с известным размером: обновите yt-dlp и проверьте JS-движок (/ytcheck).',
      });
    }
    if (best.merged) await ensureFfmpeg();

    const args = [
      ...baseArgs,
      '-f', best.formatArg,
      '--merge-output-format', 'mp4',
      '--max-filesize', `${limitMb}M`,
      '-o', path.join(workDir, 'video.%(ext)s'),
      url,
    ];
    try {
      await runCommand('yt-dlp', args, { timeoutMs: limitMb > 50 ? TIMEOUTS.videoMs * 3 : TIMEOUTS.videoMs });
    } catch (err) {
      console.error('yt-dlp error:', err.message);
      throw classifyError(err, limitMb);
    }
    const buffer = await readLimited(await findOutputFile(workDir, 'video'), limitMb);
    return {
      buffer,
      title: info.title || '',
      duration: Math.round(info.duration || 0),
      width: best.width,
      height: best.height,
    };
  } finally {
    await cleanupWorkDir(workDir);
  }
}

function cleanPerformer(value) {
  return String(value || '').replace(/\s*-\s*Topic$/i, '').trim();
}

/** YouTube-музыка: аудиодорожка в MP3, битрейт подбирается под длительность и лимит. */
async function downloadYoutubeMusic(url) {
  await ensureYtdlp();
  await ensureFfmpeg();
  const workDir = await createWorkDir();
  try {
    const baseArgs = await buildBaseArgs(workDir);
    const info = await fetchInfo(url, baseArgs);
    if (info.is_live || info.live_status === 'is_live') {
      throw new DownloaderError('Прямые трансляции скачать нельзя.', { code: 'unavailable' });
    }

    const duration = Number(info.duration) || 0;
    if (!duration || duration > LIMITS.audioMaxMinutes * 60) {
      throw new DownloaderError(`Слишком длинная запись: музыку можно скачать до ${LIMITS.audioMaxMinutes} минут.`, { code: 'too-large' });
    }
    const kbps = chooseAudioBitrate(duration, LIMITS.audioMb * MB);
    if (!kbps) {
      throw new DownloaderError(`Запись не помещается в ${LIMITS.audioMb} МБ даже в минимальном качестве.`, { code: 'too-large' });
    }

    const args = [
      ...baseArgs,
      '-f', 'bestaudio/best',
      '-x', '--audio-format', 'mp3', '--audio-quality', `${kbps}K`,
      '--embed-metadata',
      '-o', path.join(workDir, 'audio.%(ext)s'),
      url,
    ];
    try {
      await runCommand('yt-dlp', args, { timeoutMs: TIMEOUTS.audioMs });
    } catch (err) {
      console.error('yt-dlp error:', err.message);
      throw classifyError(err, LIMITS.audioMb);
    }
    const buffer = await readLimited(await findOutputFile(workDir, 'audio'), LIMITS.audioMb);
    return {
      buffer,
      title: info.track || info.title || '',
      performer: cleanPerformer(info.artist || info.creator || info.channel || info.uploader),
      duration: Math.round(duration),
      kbps,
    };
  } finally {
    await cleanupWorkDir(workDir);
  }
}

// ---------- отправка результата ----------

function safeFileName(title, extension) {
  const base = String(title || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${base || 'download'}.${extension}`;
}

async function sendResult(ctx, kind, result) {
  const title = result.title ? `\n\n${escapeMarkdown(result.title.slice(0, 200))}` : '';

  if (kind === 'music') {
    await ctx.replyWithAudio(
      { source: result.buffer, filename: safeFileName(result.title, 'mp3') },
      {
        caption: `${TITLE}\n\n🎵 MP3 ${result.kbps} кбит/с · ${formatBytes(result.buffer.length)}`,
        parse_mode: 'Markdown',
        title: result.title || undefined,
        performer: result.performer || undefined,
        duration: result.duration || undefined,
        ...backOnly(BACK_TARGET),
      },
    );
    countOperation(ctx);
    return;
  }

  const details = kind === 'youtube'
    ? `\n🎞 ${result.height ? `${result.height}p · ` : ''}${formatBytes(result.buffer.length)}`
    : '';
  await ctx.replyWithVideo(
    { source: result.buffer, filename: safeFileName(result.title, 'mp4') },
    {
      caption: `${TITLE}${title}${details}`,
      parse_mode: 'Markdown',
      supports_streaming: true,
      width: result.width || undefined,
      height: result.height || undefined,
      duration: result.duration || undefined,
      ...backOnly(BACK_TARGET),
    },
  );
  countOperation(ctx);
}

// ---------- задание: статус -> загрузка -> результат/ошибка ----------

// Из текстового сообщения: статус - отдельное сообщение, которое потом удаляем.
function textReporter(ctx) {
  let message = null;
  return {
    async start(text) { message = await sendProcessingMessage(ctx, text); },
    async finish() { await deleteProcessingMessage(ctx, message); },
    async fail(text) {
      await deleteProcessingMessage(ctx, message);
      await ctx.reply(text, { parse_mode: 'Markdown', ...backOnly(BACK_TARGET) });
    },
  };
}

// Из кнопки: статус - само сообщение с кнопками.
function buttonReporter(ctx) {
  return {
    async start(text) { await ctx.editMessageText(text, { parse_mode: 'Markdown' }).catch(() => {}); },
    async finish() { await ctx.deleteMessage().catch(() => {}); },
    async fail(text) {
      await ctx.editMessageText(text, { parse_mode: 'Markdown', ...backOnly(BACK_TARGET) })
        .catch(() => ctx.reply(text, { parse_mode: 'Markdown', ...backOnly(BACK_TARGET) }));
    },
  };
}

const JOBS = {
  instagram: { download: downloadQuickVideo, status: '⏳ Скачиваю видео...', limitMb: () => LIMITS.shortMb },
  short: { download: downloadQuickVideo, status: '⏳ Скачиваю видео...', limitMb: () => LIMITS.shortMb },
  youtube: { download: (url, opts) => downloadYoutubeVideo(url, opts), status: '⏳ Скачиваю видео, подбираю качество...', limitMb: () => LIMITS.videoMb },
  music: { download: downloadYoutubeMusic, status: '⏳ Скачиваю музыку и конвертирую в MP3...', limitMb: () => LIMITS.audioMb },
};

async function runJob(ctx, kind, url, reporter) {
  const job = JOBS[kind];
  await reporter.start(`${TITLE}\n\n${job.status}`);
  try {
    const result = await job.download(url);
    await reporter.finish();
    await sendResult(ctx, kind, result);
  } catch (err) {
    const error = classifyError(err, job.limitMb());
    // Пользователю - понятный текст, администратору - причина и что чинить (в лог)
    console.error(`[downloader:${kind}] ${error.code}${error.hint ? ` - ${error.hint}` : ''}`);
    await reporter.fail(`${TITLE}\n\n❌ ${error.message}`);
  }
}

// ---------- выбор "видео или музыка" для обычной YouTube-ссылки ----------

function rememberUrl(ctx, url) {
  ensureToolkitSession(ctx);
  ctx.session.ytPending = { url, savedAt: Date.now() };
}

function recallUrl(ctx) {
  const pending = ctx.session?.ytPending;
  if (!pending || Date.now() - pending.savedAt > PENDING_TTL_MS) return null;
  return pending.url;
}

function choiceKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback(`🎬 Видео (до ${LIMITS.videoMb} МБ)`, 'utilities:yt:video')],
    [Markup.button.callback('🎵 Музыка (MP3)', 'utilities:yt:audio')],
    [Markup.button.callback('✖ Отмена', 'utilities:yt:cancel')],
  ]);
}

// ---------- экраны ----------

function buildStartText() {
  return [
    TITLE,
    '',
    '✏️ Пришлите ссылку:',
    ' Instagram, Yt shorts, обычное YouTube-видео или YouTube-музыка.',
    ` YouTube видео: бот подберёт лучшее качество в пределах ${LIMITS.videoMb} МБ`,
    ' Не обязательно заходить в меню - /download *ccылка*', 
  ].join('\n');
}

function buildHelpText(admin) {
  const lines = [
    TITLE,
    '',
    '*Как пользоваться*',
    'Просто отправьте ссылку в чат или /download *ссылка*, заходить в меню не обязательно.',
    '',
    '*Что умеет*',
    ' Instagram Reels, посты и IGTV с видео - сразу в Telegram',
    ` YouTube Shorts - до ${LIMITS.shortMb} МБ`,
    ` Обычное YouTube-видео - до ${LIMITS.videoMb} МБ: бот сам выберет максимальное качество, которое поместится`,
    ` Музыка - MP3 до ${LIMITS.audioMb} МБ (записи до ${LIMITS.audioMaxMinutes} минут).`,
    '',
    ' *Если не скачалось*',
    '- видео приватное, удалено или закрыто по региону;',
    '- Instagram просит вход: доступны только публичные ролики;',
    `- видео слишком длинное, чтобы поместиться в ${LIMITS.videoMb} МБ - скачайте музыку или ролик покороче;`,
    '- прямые трансляции не поддерживаются;',
    '- сервис временно блокирует загрузку - подождите и повторите.',
    '    [Поддерживаемые сайты](https://telegra.ph/Podderzhivaemye-sajty-11-07)' ,
  ];
  if (admin) {
    lines.push(
      '',
      '*Админу (еблану)*',
      '/ytcheck - диагностика настройки ',
      '/ytcheck <ссылка> - то же + проверка конкретной ссылки ',
    );
  }
  return lines.join('\n');
}

function startKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('❓ Помощь', `utilities:${TOOL_NAME}:help`)],
    [Markup.button.callback('⬅ Назад', BACK_TARGET)],
  ]);
}

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitUrl', {});
  await ctx.editMessageText(buildStartText(), { parse_mode: 'Markdown', ...startKeyboard() });
}

function registerActions(bot) {
  bot.action(`utilities:tool:${TOOL_NAME}`, async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });

  bot.action(`utilities:${TOOL_NAME}:help`, async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.editMessageText(buildHelpText(isAdmin(ctx)), {
      parse_mode: 'Markdown',
      link_preview_options: { is_disabled: true },
      ...Markup.inlineKeyboard([[Markup.button.callback('⬅ Назад', `utilities:tool:${TOOL_NAME}`)]]),
    });
  });

  const choose = (kind) => async (ctx) => {
    const url = recallUrl(ctx);
    if (!url) {
      await ctx.answerCbQuery('Ссылка устарела - пришлите её заново.', { show_alert: true });
      return;
    }
    const key = String(ctx.chat?.id ?? ctx.from?.id);
    if (busyChats.has(key)) {
      await ctx.answerCbQuery('Уже скачиваю, подождите немного.');
      return;
    }
    // Флаг ставим до первого await: иначе два быстрых нажатия оба пройдут проверку выше
    busyChats.add(key);
    try {
      await ctx.answerCbQuery();
      await runJob(ctx, kind, url, buttonReporter(ctx));
    } finally {
      busyChats.delete(key);
    }
  };
  bot.action('utilities:yt:video', choose('youtube'));
  bot.action('utilities:yt:audio', choose('music'));

  bot.action('utilities:yt:cancel', async (ctx) => {
    await ctx.answerCbQuery();
    if (ctx.session) ctx.session.ytPending = null;
    await ctx.deleteMessage().catch(() => {});
  });

  // Диагностика настройки - только для администратора (ADMIN_ID)
  bot.command('ytcheck', async (ctx) => {
    if (!isAdmin(ctx)) {
      await ctx.reply('Команда доступна только администратору.');
      return;
    }
    const argument = String(ctx.message?.text || '').split(/\s+/)[1];
    const extraUrl = argument && /^https?:\/\//i.test(argument) ? argument : undefined;
    const processing = await sendProcessingMessage(ctx, '⏳ Проверяю настройки загрузчика...');
    try {
      const report = await buildDiagnosticsReport({ extraUrl });
      await deleteProcessingMessage(ctx, processing);
      await ctx.reply(report);
    } catch (err) {
      await deleteProcessingMessage(ctx, processing);
      console.error('ytcheck error:', err);
      await ctx.reply('Не удалось выполнить диагностику. Подробности в логе бота.');
    }
  });
}

async function handleTextInput(ctx, text) {
  clearAwaitingInput(ctx);

  const found = extractUrl(text);
  if (!found) {
    await ctx.reply(`${TITLE}\n\n⚠️ Это не похоже на ссылку Instagram или YouTube. Пришлите полный URL видео.`, {
      parse_mode: 'Markdown',
      ...backOnly(BACK_TARGET),
    });
    return;
  }

  if (found.kind === 'youtube') {
    // Обычное видео: сначала спрашиваем, что именно нужно - видео (до лимита) или музыку
    rememberUrl(ctx, found.url);
    await ctx.reply(`${TITLE}\n\nЧто скачать по этой ссылке?`, { parse_mode: 'Markdown', ...choiceKeyboard() });
    return;
  }

  await runJob(ctx, found.kind, found.url, textReporter(ctx));
}

/**
 * Скачивание без Telegram - для Mini App. Тот же yt-dlp и те же лимиты, что в боте.
 * @param {'instagram'|'short'|'music'|'youtube'} kind
 * @returns {Promise<{ kind: string, buffer: Buffer, title: string, performer?: string, duration?: number, width?: number, height?: number, kbps?: number }>}
 * @throws {DownloaderError} message - текст для пользователя
 */
async function downloadForMiniApp(kind, url, opts = {}) {
  const job = JOBS[kind];
  if (!job) throw new DownloaderError('Неподдерживаемый тип ссылки.', { code: 'unsupported' });
  try {
    const result = await job.download(url, opts);
    return { kind, ...result };
  } catch (err) {
    const error = classifyError(err, opts.limitMb || job.limitMb());
    console.error(`[downloader:${kind}] ${error.code}${error.hint ? ` - ${error.hint}` : ''}`);
    throw new DownloaderError(error.message, { code: error.code });
  }
}

const MINI_VIDEO_MB = LIMITS.miniVideoMb;

module.exports = { MINI_VIDEO_MB, TOOL_NAME, registerActions, handleTextInput, isReelsLink, extractUrl, downloadForMiniApp, safeFileName, DownloaderError };
