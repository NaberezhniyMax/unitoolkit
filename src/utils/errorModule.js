// Определение "модуля" (раздела бота), в котором возникла ошибка, и классификация типа ошибки.
// Реестры инструментов подключаются лениво - чтобы не создавать циклических зависимостей
// между хранилищами и обработчиками.

const CALLBACK_PREFIXES = [
  [/^(?:main:developer|dev:)/, 'Developer'],
  [/^(?:main:documents|documents:|doc:|text:|sort:)/, 'Documents'],
  [/^(?:main:network|network:|http:|portscan:|monitor:|target:)/, 'Network'],
  [/^(?:main:fun|fun:)/, 'Fun'],
  [/^(?:main:utilities|utilities:)/, 'Utilities'],
  [/^(?:main:video)/, 'Video'],
  [/^(?:main:audio)/, 'Audio'],
  [/^(?:main:images)/, 'Images'],
  [/^(?:admin:)/, 'Admin'],
  [/^(?:main:settings|settings:|help:)/, 'Settings'],
];

const MEDIA_CATEGORY_TO_MODULE = { video: 'Video', audio: 'Audio', images: 'Images' };

let cachedToolModules = null;

function buildToolModules() {
  const map = new Map();
  // Каждый реестр грузится отдельно: сбой одного не должен отключать определение остальных.
  const safely = (fn) => {
    try { fn(); } catch (err) { /* реестр недоступен - его инструменты попадут в 'Bot' */ }
  };
  const add = (path, moduleName) => safely(() => {
    Object.keys(require(path) || {}).forEach((name) => map.set(name, moduleName));
  });

  add('../bot/tools/developer', 'Developer');
  add('../bot/tools/documents', 'Documents');
  add('../bot/tools/network', 'Network');
  add('../bot/tools/fun', 'Fun');
  add('../bot/tools/utilities', 'Utilities');

  safely(() => {
    Object.keys(require('../bot/tools/settings')).forEach((name) => {
      map.set(name, name.toLowerCase().startsWith('admin') ? 'Admin' : 'Settings');
    });
  });

  // Медиа-инструменты: раздел (Video/Audio/Images) берём из категории в definitions.js.
  safely(() => {
    const { MEDIA_TOOL_DEFINITIONS } = require('../bot/tools/media/definitions');
    Object.values(MEDIA_TOOL_DEFINITIONS).forEach((def) => {
      map.set(def.toolName, MEDIA_CATEGORY_TO_MODULE[def.category] || 'Images');
      map.set(def.key, MEDIA_CATEGORY_TO_MODULE[def.category] || 'Images');
    });
  });

  return map;
}

function toolModules() {
  if (!cachedToolModules) cachedToolModules = buildToolModules();
  return cachedToolModules;
}

function moduleFromCallback(data) {
  if (typeof data !== 'string') return null;

  // media:tool:<key>, media:tool:<key>:preset:..., media:<key>:process / cancel
  const media = data.match(/^media:(?:tool:)?([A-Za-z0-9]+)/);
  if (media) {
    const key = media[1];
    const found = toolModules().get(key);
    if (found) return found;

    // Инструменты со своей фабрикой (Trim, Merge...) могут не быть в definitions.js - тогда по имени.
    if (/video|gif|circle|fps/i.test(key)) return 'Video';
    if (/audio|voice|mp3|volume|pitch/i.test(key)) return 'Audio';
  }

  const hit = CALLBACK_PREFIXES.find(([re]) => re.test(data));
  return hit ? hit[1] : null;
}

/** Раздел бота, в котором сейчас обрабатывается апдейт (по нажатой кнопке или ожидаемому вводу). */
function detectModule(ctx) {
  try {
    const fromCallback = moduleFromCallback(ctx?.callbackQuery?.data);
    if (fromCallback) return fromCallback;

    const awaitingTool = ctx?.session?.awaitingInput?.tool;
    if (awaitingTool) {
      const found = toolModules().get(awaitingTool);
      if (found) return found;
    }
  } catch (err) {
    // определение модуля не должно мешать логированию самой ошибки
  }
  return 'Bot';
}

/** Группа ошибки по её тексту - чтобы в списке было видно, API это, сеть или код. */
function classifyError(err) {
  const message = String(err?.message || err || '');
  const name = String(err?.name || '');
  const code = String(err?.code || '');

  if (name === 'TelegramError' || err?.response?.error_code) return 'Telegram API';
  if (/timeout|timed out|ETIMEDOUT|ESOCKETTIMEDOUT|AbortError/i.test(`${message} ${code} ${name}`)) return 'Timeout';
  if (/ECONNREFUSED|ENOTFOUND|ECONNRESET|EAI_AGAIN|EPIPE|socket hang up|fetch failed|network/i.test(`${message} ${code}`)) return 'Network Error';
  if (/\b(?:HTTP|status(?: code)?)\b[^\d]{0,12}[45]\d\d|\b[45]\d\d\b.*(?:error|bad|forbidden|unauthorized|too many)|rate limit|api key|groq|yt-dlp/i.test(message)) return 'API Error';
  if (/ENOENT|EACCES|ENOSPC|EMFILE|EISDIR|file is too big|no such file/i.test(`${message} ${code}`)) return 'File Error';
  if (/ffmpeg|ffprobe|tesseract|exiftool|libreoffice|ghostscript|spawn|exited with code|command failed/i.test(message)) return 'Processing Error';
  if (/^(TypeError|ReferenceError|SyntaxError|RangeError)$/.test(name)) return 'Code Error';
  return 'Error';
}

/** Убирает из текста всё "переменное" (числа, id, пути), чтобы одинаковые ошибки склеивались в группу. */
function normalizeMessage(message) {
  return String(message || '')
    .toLowerCase()
    .replace(/(?:[a-z]:)?[\\/][^\s'"`]+/g, '<path>')
    .replace(/\b[0-9a-f]{8,}\b/g, '<hex>')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

module.exports = { detectModule, classifyError, normalizeMessage };
