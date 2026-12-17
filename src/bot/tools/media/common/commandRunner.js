const { execFile } = require('child_process');

const COMMAND_ENV = {
  ffmpeg: 'FFMPEG_PATH',
  ffprobe: 'FFPROBE_PATH',
  exiftool: 'EXIFTOOL_PATH',
  rembg: 'REMBG_PATH',
  'yt-dlp': 'YTDLP_PATH',
};

function resolveCommand(command) {
  return process.env[COMMAND_ENV[command]] || command;
}

// Баннер ffmpeg (версия, configuration:, libavutil ...) занимает первые ~15 строк stderr, а настоящая причина
// сбоя - в самом конце. Раньше в журнал ошибок попадало только начало, то есть один баннер без причины.
// Убираем служебные строки и оставляем хвост вывода.
const BANNER_LINE = /^(ffmpeg|ffprobe) version |^\s*(built with|configuration:|lib[a-z]+\s+\d+\.\s*\d+\.\s*\d+|Copyright \(c\))/i;
const MAX_DETAILS_CHARS = 1500;

function summarizeOutput(raw) {
  const text = String(raw || '').trim();
  if (!text) return '(пустой вывод)';
  const lines = text.split(/\r?\n/).filter((line) => line.trim() && !BANNER_LINE.test(line));
  const tail = (lines.length ? lines : text.split(/\r?\n/)).slice(-12).join('\n');
  return tail.length > MAX_DETAILS_CHARS ? `...${tail.slice(-MAX_DETAILS_CHARS)}` : tail;
}

// options.maxBuffer - лимит вывода в байтах (по умолчанию 1 МБ, как у execFile). Нужен, например,
// для `yt-dlp --dump-single-json`: описание YouTube-видео со списком форматов весит несколько МБ.
function runCommand(command, args, options = {}) {
  const timeout = options.timeoutMs || 120000;
  const execOptions = { timeout };
  if (options.maxBuffer) execOptions.maxBuffer = options.maxBuffer;

  return new Promise((resolve, reject) => {
    execFile(resolveCommand(command), args, execOptions, (error, stdout, stderr) => {
      if (error) {
        const details = summarizeOutput(stderr || stdout || error.message);
        // error.killed - процесс остановлен по таймауту: помечаем, чтобы это было видно в тексте ошибки
        reject(new Error(`${command} failed: ${error.killed ? `timeout after ${timeout} ms. ` : ''}${details}`));
        return;
      }

      resolve({ stdout, stderr });
    });
  });
}

// У разных бинарников разный флаг для проверки версии — единый '-version' для всех
// приводил к ложному "не найден" для exiftool (у него флаг -ver) и rembg (--version).
const VERSION_FLAGS = {
  ffmpeg: '-version',
  ffprobe: '-version',
  exiftool: '-ver',
  rembg: '--version',
};

async function commandExists(command) {
  try {
    const flag = VERSION_FLAGS[command] || '--version';
    await runCommand(command, [flag], { timeoutMs: 5000 });
    return true;
  } catch (err) {
    return false;
  }
}

module.exports = { runCommand, commandExists, resolveCommand };
