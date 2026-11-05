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

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(resolveCommand(command), args, { timeout: options.timeoutMs || 120000 }, (error, stdout, stderr) => {
      if (error) {
        const details = stderr || stdout || error.message;
        reject(new Error(`${command} failed: ${details}`));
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
