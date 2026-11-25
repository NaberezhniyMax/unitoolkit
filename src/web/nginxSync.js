const fs = require('fs/promises');
const { maxPossibleUploadMb } = require('../utils/limitsStore');

// Согласование лимитов загрузки между приложением (.env + админ-панель) и nginx (client_max_body_size).
// Если nginx пропускает меньше, чем разрешило приложение, пользователь получит безликую 413 от nginx
// вместо понятного сообщения - поэтому лимиты в админке не принимаются, пока nginx их не вмещает.
const DEFAULT_SITE_PATH = '/etc/nginx/sites-available/toolkit';
const OVERHEAD_MB = 2; // служебные поля multipart
const REQUEST_FACTOR = 2;
const DIRECTIVE = /^(\s*)client_max_body_size\s+(\d+(?:\.\d+)?)\s*([kKmMgG]?)\s*;[^\n]*$/gm;

const sitePath = () => process.env.NGINX_SITE_PATH || DEFAULT_SITE_PATH;

/**
 * Сколько МБ должен пропускать nginx и столько же принимает приложение на весь запрос (все файлы задачи вместе):
 * WEBAPP_MAX_REQUEST_MB, а если не задан - двойной самый большой лимит файла (хватает на несколько файлов сразу).
 */
function requiredRequestMb() {
  const override = Number(process.env.WEBAPP_MAX_REQUEST_MB);
  if (Number.isFinite(override) && override > 0) return Math.ceil(override);
  return Math.ceil(maxPossibleUploadMb() * REQUEST_FACTOR + OVERHEAD_MB);
}

const toMb = (value, unit) => {
  const n = Number(value);
  switch (String(unit).toLowerCase()) {
    case 'k': return n / 1024;
    case 'g': return n * 1024;
    case 'm': return n;
    default: return n / (1024 * 1024); // голые байты
  }
};

/** Минимальное значение client_max_body_size в конфиге (0 в nginx = без ограничения -> Infinity). null - директивы нет (действует умолчание nginx, 1 МБ). */
function parseNginxLimitMb(text) {
  const values = [...String(text).matchAll(DIRECTIVE)].map((m) => (Number(m[2]) === 0 ? Infinity : toMb(m[2], m[3])));
  return values.length ? Math.min(...values) : null;
}

/** Выставляет директиву: заменяет все найденные, а если их нет - вставляет после первой строки server_name. */
function setNginxLimit(text, mb) {
  const line = `client_max_body_size ${mb}m;`;
  if (DIRECTIVE.test(text)) {
    DIRECTIVE.lastIndex = 0;
    return text.replace(DIRECTIVE, (_, indent) => `${indent}${line}`);
  }
  DIRECTIVE.lastIndex = 0;
  const withServerName = text.replace(/^(\s*)(server_name\s[^;]*;)/m, (_, indent, directive) => `${indent}${directive}\n${indent}${line}`);
  if (withServerName === text) throw new Error('В конфиге не найдено ни client_max_body_size, ни server_name: добавьте директиву вручную.');
  return withServerName;
}

/** Состояние для админ-панели и скрипта. Не бросает: нечитаемый конфиг - обычная ситуация (приложение без доступа к /etc/nginx). */
async function checkNginx() {
  const requiredMb = requiredRequestMb();
  const file = sitePath();
  try {
    const text = await fs.readFile(file, 'utf8');
    const nginxMb = parseNginxLimitMb(text);
    // Без директивы nginx использует 1 МБ.
    const effective = nginxMb === null ? 1 : nginxMb;
    return { path: file, readable: true, nginxMb: Number.isFinite(effective) ? effective : null, unlimited: effective === Infinity, defaulted: nginxMb === null, requiredMb, ok: effective >= requiredMb };
  } catch (err) {
    return { path: file, readable: false, nginxMb: null, unlimited: false, defaulted: false, requiredMb, ok: null };
  }
}

module.exports = { REQUEST_FACTOR, requiredRequestMb, parseNginxLimitMb, setNginxLimit, checkNginx, sitePath, OVERHEAD_MB };
