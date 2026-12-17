const fs = require('fs');
const path = require('path');

// Mini App грузится в WebView клиентов Telegram, которые иногда игнорируют Cache-Control и держат старые ES-модули:
// после деплоя пользователь видит прежний интерфейс (например, без новых игр). Лечим это на уровне URL:
// index.html и КАЖДЫЙ относительный import в js-файлах получают ?v=<сборка>. Сборка меняется при каждом запуске
// сервера (то есть при каждом деплое), поэтому адреса модулей новые и кэш WebView их не знает.

const IMPORT_RE = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"?\n]+\.js)(?:\?[^'"\n]*)?\2/g;

/** Добавляет ?v=<build> ко всем относительным import / import() / export from в коде модуля. */
function rewriteImports(code, build) {
  return code.replace(IMPORT_RE, (match, lead, quote, spec) => `${lead}${quote}${spec}?v=${build}${quote}`);
}

/** Прописывает ?v=<build> у styles.css и js/main.js в index.html. */
function versionIndexHtml(html, build) {
  return html
    .replace(/(href=")(styles\.css)(")/g, `$1$2?v=${build}$3`)
    .replace(/(src=")(js\/[^"?]+\.js)(")/g, `$1$2?v=${build}$3`);
}

const NO_STORE = 'no-store, no-cache, must-revalidate, proxy-revalidate';

function createVersionedAssets(publicDir, build) {
  const root = path.resolve(publicDir);
  const cache = new Map(); // файл -> { mtimeMs, body }

  function readCached(file, transform) {
    const stat = fs.statSync(file);
    const hit = cache.get(file);
    if (hit && hit.mtimeMs === stat.mtimeMs) return hit.body;
    const body = transform(fs.readFileSync(file, 'utf8'));
    cache.set(file, { mtimeMs: stat.mtimeMs, body });
    return body;
  }

  function send(res, type, body) {
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', NO_STORE);
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.send(body);
  }

  /** Подключать ДО express.static на пути /app: перехватывает index.html и *.js, остальное отдаёт дальше. */
  return function versionedAssets(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let rel = decodeURIComponent(req.path || '/');
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, `.${rel}`);
    if (file !== root && !file.startsWith(root + path.sep)) return next(); // выход за пределы public
    const isHtml = rel === '/index.html';
    const isJs = rel.endsWith('.js');
    if (!isHtml && !isJs) return next();
    try {
      if (!fs.statSync(file).isFile()) return next();
      if (isHtml) return send(res, 'text/html; charset=utf-8', readCached(file, (html) => versionIndexHtml(html, build)));
      return send(res, 'application/javascript; charset=utf-8', readCached(file, (code) => rewriteImports(code, build)));
    } catch (err) {
      return next(); // файла нет - пусть решает express.static (404)
    }
  };
}

module.exports = { createVersionedAssets, rewriteImports, versionIndexHtml };
