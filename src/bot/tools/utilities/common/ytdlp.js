const fs = require('fs/promises');
const path = require('path');
const { runCommand } = require('../../media/common/commandRunner');

/**
 * Общие вещи для загрузчиков на yt-dlp (Instagram, YouTube Shorts, YouTube видео и музыка):
 * настройки из переменных окружения, подготовка cookies / JS-движка / прокси, выбор формата под
 * лимит размера и перевод ошибок yt-dlp в понятные сообщения. Подробная инструкция по настройке:
 * docs/DOWNLOADER_SETUP.md.
 */

function envNumber(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const LIMITS = {
  // Reels и Shorts: с запасом от лимита Telegram Bot API на загрузку файла ботом (50 МБ)
  shortMb: envNumber('DOWNLOAD_MAX_MB', 45),
  // Обычные YouTube-видео: файл подбирается по качеству так, чтобы уложиться в этот размер
  videoMb: envNumber('YT_VIDEO_MAX_MB', 20),
  // YouTube-музыка (MP3): битрейт подбирается по длительности
  audioMb: envNumber('YT_AUDIO_MAX_MB', 45),
  // Дольше - не берём: ни в лимит видео, ни в разумное время перекодирования не уложиться
  audioMaxMinutes: envNumber('YT_AUDIO_MAX_MINUTES', 60),
  // Обычные YouTube-видео в Mini App (результат скачивается, а не уходит ботом): лимит выше, чем в чате
  miniVideoMb: envNumber('YT_MINIAPP_VIDEO_MAX_MB', 100),
};

const TIMEOUTS = { infoMs: 60000, shortMs: 90000, videoMs: 180000, audioMs: 360000 };

class DownloaderError extends Error {
  constructor(message, { code = 'unknown', hint = '' } = {}) {
    super(message);
    this.code = code;
    this.hint = hint; 
  }
}

// ---------- JS-движок, cookies, прокси ----------

/**
 * Для YouTube yt-dlp нужен внешний JS-движок. Deno он включает сам, Node надо включить флагом
 * (нужен Node 22+) - бот и так работает на Node, поэтому берём его.
 * YTDLP_JS_RUNTIME: "none" - ничего не добавлять; иначе значение уходит в --js-runtimes как есть
 * (например "node:/usr/bin/node" или "deno:/opt/deno/bin/deno").
 */
function getJsRuntimeArgs() {
  const custom = process.env.YTDLP_JS_RUNTIME;
  if (custom) return custom.toLowerCase() === 'none' ? [] : ['--js-runtimes', custom];

  const major = Number(process.versions.node.split('.')[0]);
  return major >= 22 ? ['--js-runtimes', `node:${process.execPath}`] : [];
}

function getCookiesSource() {
  if (process.env.YTDLP_COOKIES) return { type: 'file', value: process.env.YTDLP_COOKIES };
  if (process.env.YTDLP_COOKIES_B64) return { type: 'base64', value: process.env.YTDLP_COOKIES_B64 };
  return null;
}

/**
 * Кладёт cookies в рабочую папку запуска и возвращает аргумент для yt-dlp. Копия нужна, потому что
 * yt-dlp перезаписывает файл cookies при выходе: исходник (в т.ч. смонтированный только для чтения)
 * не трогаем, а параллельные запуски не мешают друг другу. Папка удаляется после запуска.
 */
async function prepareCookiesArgs(workDir) {
  const source = getCookiesSource();
  if (!source) return [];

  const target = path.join(workDir, 'cookies.txt');
  try {
    if (source.type === 'file') {
      await fs.copyFile(source.value, target);
    } else {
      await fs.writeFile(target, Buffer.from(source.value, 'base64'));
    }
    await fs.chmod(target, 0o600);
  } catch (err) {
    console.error(`Не удалось подготовить cookies для yt-dlp (${source.type}): ${err.message}`);
    return [];
  }
  return ['--cookies', target];
}

/** Общие аргументы всех запусков yt-dlp в этом боте. */
async function buildBaseArgs(workDir) {
  const args = ['--no-playlist', '--no-warnings', '--no-progress', '--socket-timeout', '15'];
  args.push(...getJsRuntimeArgs());
  if (process.env.YTDLP_PROXY) args.push('--proxy', process.env.YTDLP_PROXY);
  args.push(...(await prepareCookiesArgs(workDir)));
  return args;
}

// ---------- ошибки ----------

const ERROR_RULES = [
  { code: 'too-large', test: /max-filesize|larger than max|file is larger/,
    user: (limitMb) => `Видео слишком большое для отправки в Telegram (лимит ${limitMb} МБ).` },
  { code: 'age', test: /confirm your age|age.restricted|inappropriate for some users/,
    user: () => 'Видео с возрастным ограничением: без входа в аккаунт его не скачать.',
    hint: 'Возрастные видео требуют cookies.' },
  { code: 'bot-check', test: /sign in to confirm you.?re not a bot|confirm you.?re not a bot/,
    user: () => 'YouTube сейчас блокирует загрузку с сервера бота. Попробуйте позже.',
    hint: 'YouTube требует вход с IP сервера: добавьте свежие cookies (YTDLP_COOKIES) или прокси (YTDLP_PROXY)' },
  { code: 'js-runtime', test: /javascript runtime|n challenge|signature solving|jsc|challenge solving/,
    user: () => 'Сервис загрузки YouTube сейчас недоступен. Администратор уже может это исправить, попробуйте позже.',
    hint: 'yt-dlp не смог выполнить JS-проверку YouTube: нужен JS-движок (Node 22+ / Deno) и свежий yt-dlp. JS-движок".' },
  { code: 'login', test: /login required|log in|rate.?limit|empty media response|requiring login|checkpoint/,
    user: () => 'Instagram не отдал видео: оно закрыто, удалено или нужен вход в аккаунт. Попробуйте другую публичную ссылку.',
    hint: 'Instagram требует вход или ограничил запросы с IP сервера: подключите cookies (YTDLP_COOKIES).' },
  { code: 'private', test: /private video|video is private|members.only|join this channel/,
    user: () => 'Видео приватное или доступно только участникам канала.' },
  { code: 'unavailable', test: /unavailable|not available|removed|deleted|404|copyright|blocked it/,
    user: () => 'Видео недоступно: оно удалено, закрыто или ограничено по региону.' },
  { code: 'format', test: /requested format is not available|only images are available|no video formats/,
    user: () => 'Для этого видео не нашлось подходящего формата.',
    hint: 'Часто лечится обновлением yt-dlp (yt-dlp -U) и установкой JS-движка. См. docs/DOWNLOADER_SETUP.md.' },
  { code: 'forbidden', test: /http error 403|403: forbidden/,
    user: () => 'YouTube отклонил загрузку. Попробуйте позже.',
    hint: 'HTTP 403: обновите yt-dlp, проверьте cookies/прокси. См. docs/DOWNLOADER_SETUP.md.' },
  { code: 'rate-limit', test: /http error 429|too many requests/,
    user: () => 'Слишком много запросов. Подождите немного и повторите.',
    hint: 'HTTP 429: сервис ограничил запросы с IP сервера. Подключите cookies/прокси или снизьте частоту.' },
  { code: 'timeout', test: /timeout after|timed out|etimedout|connection reset/,
    user: () => 'Загрузка заняла слишком много времени. Попробуйте ещё раз или выберите видео покороче.' },
  { code: 'not-installed', test: /enoent|command not found|no such file or directory/,
    user: () => 'Загрузчик не настроен на сервере. Сообщите администратору.',
    hint: 'Не найден yt-dlp или ffmpeg: установите и/или задайте YTDLP_PATH / FFMPEG_PATH. См. docs/DOWNLOADER_SETUP.md.' },
];

/** Переводит ошибку yt-dlp в DownloaderError: понятный текст пользователю + подсказка админу. */
function classifyError(err, limitMb) {
  if (err instanceof DownloaderError) return err;
  const details = String(err?.message || '').toLowerCase();
  const rule = ERROR_RULES.find((item) => item.test.test(details));
  if (!rule) {
    return new DownloaderError('Не удалось скачать видео. Проверьте ссылку и попробуйте ещё раз позже.', {
      code: 'unknown',
      hint: 'Неизвестная ошибка yt-dlp: полный текст выше в логе. Проверьте /ytcheck.',
    });
  }
  return new DownloaderError(rule.user(limitMb), { code: rule.code, hint: rule.hint || '' });
}

// ---------- информация о видео ----------

async function fetchInfo(url, baseArgs) {
  let stdout;
  try {
    ({ stdout } = await runCommand('yt-dlp', [...baseArgs, '--dump-single-json', url], {
      timeoutMs: TIMEOUTS.infoMs,
      maxBuffer: 64 * 1024 * 1024,
    }));
  } catch (err) {
    console.error('yt-dlp (info) error:', err.message);
    throw classifyError(err);
  }
  try {
    return JSON.parse(stdout);
  } catch (err) {
    throw new DownloaderError('Не удалось разобрать ответ сервиса. Попробуйте ещё раз позже.', { code: 'unknown', hint: 'yt-dlp вернул не JSON.' });
  }
}

// ---------- выбор формата ----------

function formatSize(format, duration) {
  if (format.filesize) return format.filesize;
  if (format.filesize_approx) return format.filesize_approx;
  if (format.tbr && duration) return ((format.tbr * 1000) / 8) * duration;
  return null;
}

function isDownloadable(format) {
  return format && format.format_id
    && !/^(m3u8|mhtml)/.test(format.protocol || '')
    && format.format_note !== 'storyboard';
}

const hasCodec = (value) => Boolean(value) && value !== 'none';

/**
 * Выбирает лучшее по качеству видео, которое уложится в limitBytes. Берутся только H.264/AAC (mp4/m4a):
 * Telegram проигрывает их как видео без перекодирования, а yt-dlp склеивает без потерь.
 * @returns {{ best: object|null, smallestBytes: number|null }}
 *   best: { formatArg, height, width, bytes, merged } - значение для `-f` и ожидаемый размер.
 */
function chooseVideoFormat(info, limitBytes, maxHeight = 0) {
  const duration = info.duration || 0;
  const formats = (info.formats || []).filter(isDownloadable);
  const budget = limitBytes * 0.95; // запас на контейнер и неточность оценки размера

  const progressive = formats.filter((f) => f.ext === 'mp4' && hasCodec(f.vcodec) && hasCodec(f.acodec));
  const videoOnly = formats.filter((f) => f.ext === 'mp4' && /^(avc1|h264)/.test(f.vcodec || '') && !hasCodec(f.acodec));
  // Звук около 128 кбит/с: дальше от него - хуже, чтобы не тратить лимит на премиум-звук
  const audioOnly = formats
    .filter((f) => f.ext === 'm4a' && !hasCodec(f.vcodec) && hasCodec(f.acodec))
    .sort((a, b) => Math.abs((a.abr || 128) - 128) - Math.abs((b.abr || 128) - 128));

  const options = [];
  progressive.forEach((f) => {
    const bytes = formatSize(f, duration);
    if (bytes) options.push({ formatArg: f.format_id, height: f.height || 0, width: f.width || 0, bytes, merged: false });
  });
  videoOnly.forEach((video) => {
    const videoBytes = formatSize(video, duration);
    if (!videoBytes) return;
    audioOnly.forEach((audio) => {
      const audioBytes = formatSize(audio, duration);
      if (audioBytes) {
        options.push({
          formatArg: `${video.format_id}+${audio.format_id}`,
          height: video.height || 0,
          width: video.width || 0,
          bytes: videoBytes + audioBytes,
          merged: true,
        });
      }
    });
  });

  // maxHeight - выбранное в Mini App качество: берём лучшее не выше него (если такого роста нет - ближайшее меньшее)
  const capped = maxHeight > 0 ? options.filter((option) => !option.height || option.height <= maxHeight) : options;
  const fitting = capped
    .filter((option) => option.bytes <= budget)
    .sort((a, b) => (b.height - a.height) || (b.bytes - a.bytes));
  const smallestBytes = capped.length ? Math.min(...capped.map((option) => option.bytes)) : (options.length ? Math.min(...options.map((option) => option.bytes)) : null);
  return { best: fitting[0] || null, smallestBytes };
}

/** Битрейт MP3 (кбит/с), при котором трек данной длительности уложится в лимит. null - не помещается даже в минимальный. */
function chooseAudioBitrate(durationSeconds, limitBytes) {
  const tiers = [192, 128, 96, 64];
  return tiers.find((kbps) => ((kbps * 1000) / 8) * durationSeconds * 1.03 <= limitBytes) || null;
}

module.exports = {
  LIMITS,
  TIMEOUTS,
  DownloaderError,
  getJsRuntimeArgs,
  getCookiesSource,
  buildBaseArgs,
  classifyError,
  fetchInfo,
  chooseVideoFormat,
  chooseAudioBitrate,
};
