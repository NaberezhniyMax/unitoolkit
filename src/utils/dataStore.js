const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '../../data');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function filePath(name) {
  return path.join(DATA_DIR, name);
}

/**
 * Читает JSON-файл из data/. Если файла нет или он повреждён — возвращает fallback,
 * не бросая исключение (админ-панель не должна падать из-за битого файла статистики).
 */
function readJson(name, fallback) {
  ensureDataDir();
  const target = filePath(name);

  if (!fs.existsSync(target)) return fallback;

  try {
    const raw = fs.readFileSync(target, 'utf-8');
    return JSON.parse(raw);
  } catch (err) {
    console.error(`⚠️ Не удалось прочитать ${name}, использую значение по умолчанию:`, err.message);
    return fallback;
  }
}

/**
 * Записывает JSON-файл в data/. Пишет во временный файл и переименовывает —
 * так при падении процесса посреди записи основной файл не окажется битым.
 */
function writeJson(name, data) {
  ensureDataDir();
  const target = filePath(name);
  const tmp = `${target}.tmp`;

  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, target);
}

module.exports = { readJson, writeJson, ensureDataDir, DATA_DIR };
