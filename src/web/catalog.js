const fs = require('fs');
const path = require('path');
const { isSectionEnabled } = require('../utils/toolAvailability');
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

function isToolEnabled(tool) {
  return isSectionEnabled(sectionOfTool(tool));
}

function disabledToolIds() {
  return loadCatalog().tools.filter((t) => !isToolEnabled(t)).map((t) => t.id);
}

/** Какие инструменты реально запускаются сервером (остальные отправляют в бота). */
function serverToolIds() {
  return loadCatalog().tools.filter((t) => t.runner === 'server' && hasRunner(t.id)).map((t) => t.id);
}

module.exports = { loadCatalog, sectionOfTool, isToolEnabled, disabledToolIds, serverToolIds };
