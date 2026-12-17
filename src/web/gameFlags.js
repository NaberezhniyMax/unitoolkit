const { isSectionEnabled, isToolIdEnabled, setToolEnabled } = require('../utils/toolAvailability');

// Включение и выключение отдельных игр Mini App из админки (раздел «Игры»). Хранится там же, где отключённые функции
// (ключ toolAvailabilityTools), с id вида "games:<игра>" - рядом с остальными переключателями доступности.
const GAMES = [
  { id: 'poker', name: 'Покер' },
  { id: 'crash', name: 'Crash' },
  { id: 'checkers', name: 'Шашки' },
];

const PREFIX = 'games:';
const knownGame = (id) => GAMES.some((g) => g.id === id);
const isGameToolId = (toolId) => String(toolId).startsWith(PREFIX) && knownGame(String(toolId).slice(PREFIX.length));

function isGameEnabled(id) {
  return isSectionEnabled('games') && isToolIdEnabled(`${PREFIX}${id}`);
}

/** Для админки: [{ id: 'games:crash', name, enabled }]. */
function gameTools() {
  return GAMES.map((g) => ({ id: `${PREFIX}${g.id}`, name: g.name, enabled: isToolIdEnabled(`${PREFIX}${g.id}`) }));
}

/** Идентификаторы выключенных игр (для клиента). */
function disabledGames() {
  return GAMES.filter((g) => !isGameEnabled(g.id)).map((g) => g.id);
}

module.exports = { GAMES, isGameEnabled, gameTools, disabledGames, isGameToolId, setToolEnabled };
