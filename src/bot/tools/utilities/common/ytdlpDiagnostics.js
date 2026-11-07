const fs = require('fs/promises');
const { runCommand, commandExists } = require('../../media/common/commandRunner');
const { createWorkDir, cleanupWorkDir } = require('../../../../utils/fileUtils');
const {
  LIMITS,
  TIMEOUTS,
  buildBaseArgs,
  getJsRuntimeArgs,
  getCookiesSource,
  classifyError,
} = require('./ytdlp');

// Стабильное публичное видео ("Me at the zoo") - проверка, что YouTube вообще отдаётся с этого сервера.
const YOUTUBE_TEST_URL = 'https://www.youtube.com/watch?v=jNQXAC9IaDM';
const STALE_YTDLP_DAYS = 45;
const STALE_COOKIES_DAYS = 14;

const ICONS = { ok: '✅', warn: '⚠️', fail: '❌' };

function check(status, title, detail, hint) {
  return { status, title, detail, hint };
}

function daysSince(date) {
  return Math.floor((Date.now() - date.getTime()) / 86400000);
}

async function checkYtdlp() {
  try {
    const { stdout } = await runCommand('yt-dlp', ['--version'], { timeoutMs: 10000 });
    const version = stdout.trim();
    const match = /^(\d{4})\.(\d{2})\.(\d{2})/.exec(version);
    if (match) {
      const age = daysSince(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))));
      if (age > STALE_YTDLP_DAYS) {
        return check('warn', 'yt-dlp', `версия ${version}, ей ${age} дн.`, 'Обновите: yt-dlp -U (YouTube и Instagram часто ломают старые версии).');
      }
    }
    return check('ok', 'yt-dlp', `версия ${version}`);
  } catch (err) {
    return check('fail', 'yt-dlp', 'не найден или не запускается', 'Установите yt-dlp и/или задайте путь в YTDLP_PATH (см. docs/DOWNLOADER_SETUP.md, раздел 2).');
  }
}

async function checkFfmpeg() {
  try {
    const { stdout } = await runCommand('ffmpeg', ['-version'], { timeoutMs: 10000 });
    return check('ok', 'ffmpeg', stdout.split('\n')[0].replace(/^ffmpeg version\s+/i, 'версия ').slice(0, 60));
  } catch (err) {
    return check('fail', 'ffmpeg', 'не найден', 'Нужен для склейки YouTube-видео и для MP3. Установите ffmpeg или задайте FFMPEG_PATH.');
  }
}

async function checkJsRuntime() {
  const args = getJsRuntimeArgs();
  const hasDeno = await commandExists('deno');
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  const parts = [];
  if (hasDeno) parts.push('Deno найден');
  if (args.length) parts.push(`Node ${process.versions.node} (передаётся как ${args[1].split(':')[0]})`);
  if (process.env.YTDLP_JS_RUNTIME) parts.push(`YTDLP_JS_RUNTIME=${process.env.YTDLP_JS_RUNTIME}`);

  if (parts.length) return check('ok', 'JS-движок для YouTube', parts.join('; '));
  return check(
    'warn',
    'JS-движок для YouTube',
    `Deno нет, Node ${process.versions.node} ${nodeMajor < 22 ? '(нужна версия 22+)' : ''}`,
    'Установите Deno или обновите Node до 22+. Без движка YouTube отдаёт не все форматы (docs/DOWNLOADER_SETUP.md, раздел 3).',
  );
}

/** Читает cookies только для проверки: значения не показываем, считаем домены и записи. */
async function checkCookies() {
  const source = getCookiesSource();
  if (!source) {
    return check('warn', 'Cookies', 'не настроены', 'Для Instagram и для YouTube с серверных IP они почти всегда нужны (docs/DOWNLOADER_SETUP.md, раздел 5).');
  }

  let content;
  let modified = null;
  try {
    if (source.type === 'file') {
      content = await fs.readFile(source.value, 'utf8');
      modified = (await fs.stat(source.value)).mtime;
    } else {
      content = Buffer.from(source.value, 'base64').toString('utf8');
    }
  } catch (err) {
    return check('fail', 'Cookies', `файл из YTDLP_COOKIES не читается (${err.code || err.message})`, 'Проверьте путь и права доступа.');
  }

  const lines = content.split(/\r?\n/).filter((line) => line.trim() && (!line.startsWith('#') || line.startsWith('#HttpOnly_')));
  const domains = lines.map((line) => (line.replace('#HttpOnly_', '').split('\t')[0] || '').toLowerCase());
  const hasYoutube = domains.some((domain) => domain.includes('youtube.com'));
  const hasInstagram = domains.some((domain) => domain.includes('instagram.com'));

  const detail = [
    source.type === 'file' ? 'файл' : 'из YTDLP_COOKIES_B64',
    `${lines.length} записей`,
    `YouTube: ${hasYoutube ? 'есть' : 'нет'}`,
    `Instagram: ${hasInstagram ? 'есть' : 'нет'}`,
  ];
  if (modified) detail.push(`обновлён ${daysSince(modified)} дн. назад`);

  if (lines.length === 0) return check('fail', 'Cookies', 'файл пустой или не в формате Netscape', 'Экспортируйте cookies.txt расширением браузера (раздел 5).');
  if (modified && daysSince(modified) > STALE_COOKIES_DAYS) {
    return check('warn', 'Cookies', detail.join(', '), 'YouTube быстро "протухает": если загрузки перестали работать, экспортируйте cookies заново.');
  }
  return check(hasYoutube || hasInstagram ? 'ok' : 'warn', 'Cookies', detail.join(', '), hasYoutube || hasInstagram ? '' : 'В файле нет youtube.com/instagram.com - экспортировали не с того сайта?');
}

function checkProxy() {
  const proxy = process.env.YTDLP_PROXY;
  if (!proxy) return check('ok', 'Прокси', 'не используется');
  // Логин/пароль в адресе прокси не показываем
  return check('ok', 'Прокси', proxy.replace(/\/\/[^@/]*@/, '//***@'));
}

/** Живая проверка: yt-dlp достаёт данные по ссылке (ничего не скачивая). */
async function checkLive(title, url) {
  const workDir = await createWorkDir();
  try {
    const baseArgs = await buildBaseArgs(workDir);
    const { stdout } = await runCommand('yt-dlp', [...baseArgs, '--simulate', '--print', '%(title)s', url], { timeoutMs: TIMEOUTS.infoMs });
    return check('ok', title, `доступно: «${stdout.split('\n')[0].trim().slice(0, 50)}»`);
  } catch (err) {
    const classified = classifyError(err);
    const firstLine = String(err.message).split('\n').find((line) => /error/i.test(line)) || String(err.message).split('\n')[0];
    return check('fail', title, `${classified.code}: ${firstLine.slice(0, 160)}`, classified.hint || 'См. docs/DOWNLOADER_SETUP.md, раздел 7.');
  } finally {
    await cleanupWorkDir(workDir);
  }
}

/**
 * Отчёт о настройке загрузчика для администратора (/ytcheck).
 * @param {{ extraUrl?: string }} [options] extraUrl - дополнительная ссылка для проверки (например Instagram Reels)
 * @returns {Promise<string>} обычный текст (без Markdown: в нём встречаются пути и сообщения yt-dlp)
 */
async function buildDiagnosticsReport({ extraUrl } = {}) {
  const [ytdlp, ffmpeg, js, cookies] = await Promise.all([checkYtdlp(), checkFfmpeg(), checkJsRuntime(), checkCookies()]);
  const results = [ytdlp, ffmpeg, js, cookies, checkProxy()];

  if (ytdlp.status !== 'fail') {
    results.push(await checkLive('YouTube (тестовое видео)', YOUTUBE_TEST_URL));
    if (extraUrl) results.push(await checkLive('Ваша ссылка', extraUrl));
  }

  const lines = ['🛠 Диагностика загрузчика Instagram / YouTube', ''];
  results.forEach((item) => {
    lines.push(`${ICONS[item.status]} ${item.title}: ${item.detail}`);
    if (item.hint) lines.push(`   → ${item.hint}`);
  });
  lines.push(
    '',
    `Лимиты: YouTube-видео ${LIMITS.videoMb} МБ, музыка ${LIMITS.audioMb} МБ, Reels/Shorts ${LIMITS.shortMb} МБ.`,
    extraUrl ? '' : 'Проверить конкретную ссылку (например Instagram): /ytcheck <ссылка>',
    'Инструкция: docs/DOWNLOADER_SETUP.md',
  );
  return lines.filter((line, index, all) => !(line === '' && all[index - 1] === '')).join('\n');
}

module.exports = { buildDiagnosticsReport, checkCookies, checkJsRuntime };
