const { getDb } = require('./db');

const KEY = 'toolAvailability';
const TOOLS_KEY = 'toolAvailabilityTools';

// Доступность двух уровней: РАЗДЕЛ главного меню (ключ 'toolAvailability') и отдельная ФУНКЦИЯ
// (ключ 'toolAvailabilityTools': храним только отключённые, { [toolId]: false }). Функция доступна,
// только если включены и она сама, и её раздел - решение о комбинации принимает web/catalog.js.
const MANAGEABLE_SECTIONS = [
  { id: 'developer', label: '💻 Разработчикам' },
  { id: 'documents', label: '📄 Документы' },
  { id: 'video', label: '🎥 Видео' },
  { id: 'audio', label: '🎵 Аудио' },
  { id: 'images', label: '🖼 Изображения' },
  { id: 'network', label: '🌐 Сеть' },
  { id: 'fun', label: '🎉 Развлечения' },
  { id: 'utilities', label: '🧮 Утилиты' },
  { id: 'games', label: '🎮 Игры Mini App (Покер, Crash, Шашки)' },
];

function loadAvailability() {
  const row = getDb().prepare('SELECT value FROM kv WHERE key = ?').get(KEY);
  if (!row) return {};
  try {
    return JSON.parse(row.value) || {};
  } catch (err) {
    return {};
  }
}

/** По умолчанию (при отсутствии записи) раздел считается включённым. */
function isSectionEnabled(sectionId) {
  return loadAvailability()[sectionId] !== false;
}

function setSectionEnabled(sectionId, enabled) {
  const map = loadAvailability();
  map[sectionId] = enabled;
  getDb().prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(KEY, JSON.stringify(map));
}

function toggleSection(sectionId) {
  const enabled = !isSectionEnabled(sectionId);
  setSectionEnabled(sectionId, enabled);
  return enabled;
}

function loadToolMap() {
  const row = getDb().prepare('SELECT value FROM kv WHERE key = ?').get(TOOLS_KEY);
  if (!row) return {};
  try {
    const parsed = JSON.parse(row.value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    return {};
  }
}

/** По умолчанию функция включена. */
function isToolIdEnabled(toolId) {
  return loadToolMap()[toolId] !== false;
}

function setToolEnabled(toolId, enabled) {
  const map = loadToolMap();
  if (enabled) delete map[toolId]; // включённые не храним - запись не растёт
  else map[toolId] = false;
  getDb().prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(TOOLS_KEY, JSON.stringify(map));
}

function toggleToolId(toolId) {
  const enabled = !isToolIdEnabled(toolId);
  setToolEnabled(toolId, enabled);
  return enabled;
}

/** Множество id отключённых функций (одним чтением). */
function disabledToolIdSet() {
  const map = loadToolMap();
  return new Set(Object.keys(map).filter((id) => map[id] === false));
}

module.exports = {
  MANAGEABLE_SECTIONS,
  isToolIdEnabled,
  setToolEnabled,
  toggleToolId,
  disabledToolIdSet,
  isSectionEnabled,
  setSectionEnabled,
  toggleSection,
};
