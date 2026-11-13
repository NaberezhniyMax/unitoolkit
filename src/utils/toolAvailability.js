const { readJson, writeJson } = require('./dataStore');

const FILE_NAME = 'toolAvailability.json';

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
  return readJson(FILE_NAME, {});
}

/** По умолчанию (при отсутствии записи) раздел считается включённым. */
function isSectionEnabled(sectionId) {
  const map = loadAvailability();
  return map[sectionId] !== false;
}

function setSectionEnabled(sectionId, enabled) {
  const map = loadAvailability();
  map[sectionId] = enabled;
  writeJson(FILE_NAME, map);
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
