const { getDb } = require('./db');
const { DEFAULT_CITIES } = require('../content/cities');
const { DEFAULT_HANGMAN_WORDS } = require('../content/hangmanWords');
const { DEFAULT_WORDLE_WORDS } = require('../content/wordleWords');
const { DEFAULT_TRUTH_QUESTIONS, DEFAULT_DARE_QUESTIONS } = require('../content/truthOrDare');

// Реестр редактируемых словарей контента. Каждый словарь - простой список строк, хранится
// в таблице content_lists (ключ -> JSON-массив). Игры читают список каждый раз заново
// через getList(), поэтому правки из Admin Panel применяются сразу, без перезапуска бота.
const CONTENT_DEFS = {
  cities: {
    defaults: DEFAULT_CITIES,
    label: '🏙 Города',
    gameLabel: 'Города',
  },
  hangmanWords: {
    defaults: DEFAULT_HANGMAN_WORDS,
    label: '🪢 Слова (Виселица)',
    gameLabel: 'Виселица',
  },
  wordleWords: {
    defaults: DEFAULT_WORDLE_WORDS,
    label: '🔤 Слова (Вордл, 5 букв)',
    gameLabel: 'Вордл (Mini App)',
  },
  truth: {
    defaults: DEFAULT_TRUTH_QUESTIONS,
    label: '🙈 Правда - вопросы',
    gameLabel: 'Правда или действие',
  },
  dare: {
    defaults: DEFAULT_DARE_QUESTIONS,
    label: '🔥 Действие - задания',
    gameLabel: 'Правда или действие',
  },
};

const CONTENT_KEYS = Object.keys(CONTENT_DEFS);

function getDef(key) {
  const def = CONTENT_DEFS[key];
  if (!def) throw new Error(`Неизвестный ключ контента: ${key}`);
  return def;
}

function getList(key) {
  const def = getDef(key);
  const row = getDb().prepare('SELECT items FROM content_lists WHERE key = ?').get(key);
  if (!row) return def.defaults;

  try {
    const list = JSON.parse(row.items);
    return Array.isArray(list) && list.length ? list : def.defaults;
  } catch (err) {
    return def.defaults;
  }
}

function setList(key, items) {
  getDef(key);
  getDb().prepare('INSERT INTO content_lists (key, items) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET items = excluded.items')
    .run(key, JSON.stringify(items));
  return items;
}

/** Добавляет один или несколько элементов (пустые строки и дубликаты отбрасываются). */
function addItems(key, newItems) {
  const items = [...getList(key)];
  const existingNormalized = new Set(items.map((item) => item.trim().toLowerCase()));
  const added = [];

  for (const raw of newItems) {
    const value = String(raw || '').trim();
    if (!value) continue;
    const normalized = value.toLowerCase();
    if (existingNormalized.has(normalized)) continue;
    existingNormalized.add(normalized);
    items.push(value);
    added.push(value);
  }

  if (added.length) setList(key, items);
  return { items, added };
}

/** index - 0-based позиция в списке getList(key). */
function removeItemAt(key, index) {
  const items = [...getList(key)];
  if (index < 0 || index >= items.length) return { items, removed: null };
  const [removed] = items.splice(index, 1);
  setList(key, items);
  return { items, removed };
}

module.exports = {
  CONTENT_DEFS,
  CONTENT_KEYS,
  getList,
  setList,
  addItems,
  removeItemAt,
};
