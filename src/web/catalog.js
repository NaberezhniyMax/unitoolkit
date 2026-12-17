const fs = require('fs');
const path = require('path');
const { isSectionEnabled, isToolIdEnabled, disabledToolIdSet } = require('../utils/toolAvailability');
const { hasRunner } = require('./toolRunners');

// Единый каталог инструментов лежит в public/catalog.json: его читает и фронтенд, и сервер.
let cache = null;

function loadCatalog() {
  if (!cache) {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'catalog.json'), 'utf8'));
    cache = { ...raw, byId: new Map(raw.tools.map((t) => [t.id, t])) };
  }
  return cache;
}

const FUN_TOOL_IDS = new Set(['cat', 'anycrap', 'excuse', 'fact', 'steam', 'epic']);
const SECTION_BY_CATEGORY = { dev: 'developer', video: 'video', aud: 'audio', img: 'images', doc: 'documents', net: 'network' };

/** Раздел бота, к которому относится инструмент (для отключения из админ-панели). */
function sectionOfTool(tool) {
  if (tool.cat === 'uti') return FUN_TOOL_IDS.has(tool.id) ? 'fun' : 'utilities';
  return SECTION_BY_CATEGORY[tool.cat];
}

/** Доступна, только если включён и раздел, и сама функция. */
function isToolEnabled(tool) {
  return isSectionEnabled(sectionOfTool(tool)) && isToolIdEnabled(tool.id);
}

function disabledToolIds() {
  const off = disabledToolIdSet();
  return loadCatalog().tools
    .filter((t) => off.has(t.id) || !isSectionEnabled(sectionOfTool(t)))
    .map((t) => t.id);
}

/** Функции каталога, сгруппированные по разделам бота: { [sectionId]: [{ id, name, enabled }] } (enabled - собственный флаг функции). */
function toolsBySection() {
  const off = disabledToolIdSet();
  const groups = {};
  loadCatalog().tools.forEach((t) => {
    const section = sectionOfTool(t);
    if (!section) return;
    (groups[section] ||= []).push({ id: t.id, name: t.name, enabled: !off.has(t.id) });
  });
  groups.games = require('../utils/gameFlags').gameTools();
  return groups;
}

/** Какие инструменты реально запускаются сервером (остальные отправляют в бота). */
function serverToolIds() {
  return loadCatalog().tools.filter((t) => t.runner === 'server' && hasRunner(t.id)).map((t) => t.id);
}

module.exports = { loadCatalog, sectionOfTool, isToolEnabled, disabledToolIds, toolsBySection, serverToolIds };
