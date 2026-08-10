const { readJson, writeJson } = require('./dataStore');

const FILE_NAME = 'toolAvailability.json';

// Управление доступностью реализовано на уровне РАЗДЕЛОВ главного меню (а не каждого
// инструмента по отдельности) — иначе админ-панели пришлось бы показывать переключатели
// для ~90 отдельных инструментов, что неудобно и мало кто использует так гранулярно.
const MANAGEABLE_SECTIONS = [
  { id: 'developer', label: '🛠 Developer' },
  { id: 'documents', label: '📄 Documents' },
  { id: 'video', label: '🎬 Video' },
  { id: 'audio', label: '🎵 Audio' },
  { id: 'images', label: '🖼 Images' },
  { id: 'network', label: '🌐 Network' },
  { id: 'fun', label: '🎉 Fun' },
  { id: 'utilities', label: '🧮 Utilities' },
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

function getAvailabilityMap() {
  return loadAvailability();
}

module.exports = {
  MANAGEABLE_SECTIONS,
  isSectionEnabled,
  setSectionEnabled,
  toggleSection,
  getAvailabilityMap,
};
