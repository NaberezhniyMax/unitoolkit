const { getDb } = require('./db');

const KEY = 'toolAvailability';

// Управление доступностью реализовано на уровне РАЗДЕЛОВ главного меню (а не каждого
// инструмента по отдельности) — иначе админ-панели пришлось бы показывать переключатели
// для ~90 отдельных инструментов, что неудобно и мало кто использует так гранулярно.
const MANAGEABLE_SECTIONS = [
  { id: 'developer', label: '💻 Разработчикам' },
  { id: 'documents', label: '📄 Документы' },
  { id: 'video', label: '🎥 Видео' },
  { id: 'audio', label: '🎵 Аудио' },
  { id: 'images', label: '🖼 Изображения' },
  { id: 'network', label: '🌐 Сеть' },
  { id: 'fun', label: '🎉 Развлечения' },
  { id: 'utilities', label: '🧮 Утилиты' },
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

module.exports = {
  MANAGEABLE_SECTIONS,
  isSectionEnabled,
  setSectionEnabled,
  toggleSection,
};
