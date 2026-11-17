const { RuleError } = require('./common');

/* Морской бой 10x10 (русские правила): флот 4+3+3+2+2+2+1x4, корабли не касаются друг друга даже углами,
   попавший стреляет снова, вокруг потопленного корабля клетки отмечаются автоматически.
   Движок общий для игры с ботом и с живым соперником. */

const SIZE = 10;
const FLEET = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1];
const PLACE_SECONDS = 120;
const TURN_SECONDS = 30;
const MISS = 1;
const HIT = 2;

const grid = (fill) => Array.from({ length: SIZE }, () => Array(SIZE).fill(fill));
const inside = (x, y) => x >= 0 && y >= 0 && x < SIZE && y < SIZE;

function cellsOf(ship) {
  return Array.from({ length: ship.len }, (_, i) => [ship.x + (ship.dir === 'h' ? i : 0), ship.y + (ship.dir === 'v' ? i : 0)]);
}

/** Проверяет расстановку: состав флота, границы, отсутствие касаний. Возвращает нормализованный список или бросает RuleError. */
function validateFleet(raw) {
  if (!Array.isArray(raw) || raw.length !== FLEET.length) throw new RuleError(`Нужно расставить все ${FLEET.length} кораблей.`);
  const ships = raw.map((s) => ({ len: Number(s?.len), x: Number(s?.x), y: Number(s?.y), dir: s?.dir === 'v' ? 'v' : 'h' }));
  const lens = ships.map((s) => s.len).sort((a, b) => b - a);
  if (lens.some((l, i) => l !== FLEET[i])) throw new RuleError('Неверный состав флота.');

  const occupied = grid(-1);
  ships.forEach((ship, idx) => {
    if (![ship.x, ship.y].every(Number.isInteger)) throw new RuleError('Некорректные координаты.');
    cellsOf(ship).forEach(([x, y]) => {
      if (!inside(x, y)) throw new RuleError('Корабль выходит за поле.');
      occupied[y][x] = idx;
    });
  });
  ships.forEach((ship, idx) => {
    cellsOf(ship).forEach(([x, y]) => {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (inside(nx, ny) && occupied[ny][nx] !== -1 && occupied[ny][nx] !== idx) throw new RuleError('Корабли не должны касаться друг друга.');
        }
      }
    });
  });
  return ships;
}

/** Случайная допустимая расстановка (используется ботом и автоподстановкой по таймеру). */
function randomFleet(rng = Math.random) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const ships = [];
    const taken = grid(false); // клетки, занятые кораблём или соседствующие с ним
    let ok = true;
    for (const len of FLEET) {
      let placed = false;
      for (let tries = 0; tries < 300 && !placed; tries += 1) {
        const dir = rng() < 0.5 ? 'h' : 'v';
        const x = Math.floor(rng() * (dir === 'h' ? SIZE - len + 1 : SIZE));
        const y = Math.floor(rng() * (dir === 'v' ? SIZE - len + 1 : SIZE));
        const ship = { len, x, y, dir };
        if (cellsOf(ship).some(([cx, cy]) => taken[cy][cx])) continue;
        cellsOf(ship).forEach(([cx, cy]) => {
          for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (inside(cx + dx, cy + dy)) taken[cy + dy][cx + dx] = true;
        });
        ships.push(ship);
        placed = true;
      }
      if (!placed) { ok = false; break; }
    }
    if (ok) return ships;
  }
  throw new Error('fleet generation failed');
}

function makeBoard(ships) {
  const occupant = grid(-1);
  const list = ships.map((s, i) => {
    cellsOf(s).forEach(([x, y]) => { occupant[y][x] = i; });
    return { ...s, hits: 0 };
  });
  return { ships: list, occupant, shots: grid(0) };
}

function create(seatCount, rng, { first = 0, bots = [] } = {}) {
  const game = {
    phase: 'placing', boards: [null, null], ready: [false, false], turn: first, first,
    finished: false, winner: null, reason: null, last: null, seq: 0, skill: 'hard',
  };
  bots.forEach((seat) => { game.boards[seat] = makeBoard(randomFleet(rng)); game.ready[seat] = true; });
  return game;
}

function actors(game) {
  if (game.finished) return [];
  if (game.phase === 'placing') return [0, 1].filter((i) => !game.ready[i]);
  return [game.turn];
}

const turnSeconds = (game) => (game.phase === 'placing' ? PLACE_SECONDS : TURN_SECONDS);

function sunk(ship) { return ship.hits >= ship.len; }

function markAround(board, ship) {
  cellsOf(ship).forEach(([x, y]) => {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const nx = x + dx;
        const ny = y + dy;
        if (inside(nx, ny) && board.shots[ny][nx] === 0) board.shots[ny][nx] = MISS;
      }
    }
  });
}

function apply(game, seat, action) {
  if (game.finished) throw new RuleError('Партия уже окончена.');

  if (action.type === 'place') {
    if (game.phase !== 'placing') throw new RuleError('Расстановка уже завершена.');
    if (game.ready[seat]) throw new RuleError('Вы уже расставили флот.');
    const ships = action.random ? randomFleet() : validateFleet(action.ships);
    game.boards[seat] = makeBoard(ships);
    game.ready[seat] = true;
    game.seq += 1;
    if (game.ready[0] && game.ready[1]) { game.phase = 'playing'; game.turn = game.first; }
    return;
  }

  if (action.type !== 'fire') throw new RuleError('Неизвестное действие.');
  if (game.phase !== 'playing') throw new RuleError('Бой ещё не начался.');
  if (seat !== game.turn) throw new RuleError('Сейчас ход соперника.');
  const x = Number(action.x);
  const y = Number(action.y);
  if (!Number.isInteger(x) || !Number.isInteger(y) || !inside(x, y)) throw new RuleError('Некорректная клетка.');
  const target = game.boards[1 - seat];
  if (target.shots[y][x] !== 0) throw new RuleError('Сюда уже стреляли.');

  game.seq += 1;
  const idx = target.occupant[y][x];
  if (idx < 0) {
    target.shots[y][x] = MISS;
    game.last = { seat, x, y, res: 'miss', seq: game.seq };
    game.turn = 1 - seat;
    return;
  }
  const ship = target.ships[idx];
  ship.hits += 1;
  target.shots[y][x] = HIT;
  if (!sunk(ship)) { game.last = { seat, x, y, res: 'hit', seq: game.seq }; return; }

  markAround(target, ship);
  game.last = { seat, x, y, res: 'sunk', seq: game.seq, ship: { len: ship.len, x: ship.x, y: ship.y, dir: ship.dir } };
  if (target.ships.every(sunk)) {
    game.finished = true;
    game.winner = seat;
    game.reason = 'fleet';
  }
}

/** Свободные для выстрела клетки по эту сторону поля. */
function freeCells(board) {
  const out = [];
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) if (board.shots[y][x] === 0) out.push([x, y]);
  return out;
}

const pick = (list, rng) => list[Math.floor(rng() * list.length)];

/** Раненые, но не потопленные корабли: клетки попаданий, не относящиеся к потопленному кораблю. */
function openHits(board) {
  const hits = [];
  board.ships.forEach((ship) => {
    if (sunk(ship)) return;
    cellsOf(ship).forEach(([x, y]) => { if (board.shots[y][x] === HIT) hits.push([x, y]); });
  });
  return hits;
}

/** Бот видит только то, что видел бы игрок: свои выстрелы и сообщения "ранил/убил". */
function botMove(game, seat, rng = Math.random) {
  if (game.finished) return null;
  if (game.phase === 'placing') return game.ready[seat] ? null : { type: 'place', random: true };
  if (seat !== game.turn) return null;
  const board = game.boards[1 - seat];
  const free = freeCells(board);
  if (!free.length) return null;
  const isFree = (x, y) => inside(x, y) && board.shots[y][x] === 0;
  const hits = openHits(board);
  const chase = game.skill === 'easy' ? rng() < 0.7 : true;

  if (hits.length && chase) {
    let candidates = [];
    if (hits.length >= 2 && game.skill !== 'easy') {
      const horizontal = hits.every(([, y]) => y === hits[0][1]);
      const vertical = hits.every(([x]) => x === hits[0][0]);
      if (horizontal || vertical) {
        const xs = hits.map(([x]) => x);
        const ys = hits.map(([, y]) => y);
        candidates = horizontal
          ? [[Math.min(...xs) - 1, hits[0][1]], [Math.max(...xs) + 1, hits[0][1]]]
          : [[hits[0][0], Math.min(...ys) - 1], [hits[0][0], Math.max(...ys) + 1]];
      }
    }
    if (!candidates.length) candidates = hits.flatMap(([x, y]) => [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]);
    candidates = candidates.filter(([x, y]) => isFree(x, y));
    if (candidates.length) { const [x, y] = pick(candidates, rng); return { type: 'fire', x, y }; }
  }

  if (game.skill !== 'easy') {
    const biggest = Math.max(...board.ships.filter((s) => !sunk(s)).map((s) => s.len));
    // охота шахматной сеткой: самый крупный корабль не пройдёт между клетками одной чётности
    const grid2 = free.filter(([x, y]) => (x + y) % 2 === 0);
    const pool = biggest > 1 && grid2.length ? grid2 : free;
    const [x, y] = pick(pool, rng);
    return { type: 'fire', x, y };
  }
  const [x, y] = pick(free, rng);
  return { type: 'fire', x, y };
}

function autoMove(game, seat) {
  if (game.finished) return null;
  if (game.phase === 'placing') return game.ready[seat] ? null : { type: 'place', random: true };
  if (seat !== game.turn) return null;
  const free = freeCells(game.boards[1 - seat]);
  if (!free.length) return null;
  const [x, y] = pick(free, Math.random);
  return { type: 'fire', x, y };
}

function forfeit(game, seat, reason = 'left') {
  if (game.finished) return;
  game.finished = true;
  game.winner = 1 - seat;
  game.reason = reason;
  game.seq += 1;
}

const shipView = (s) => ({ len: s.len, x: s.x, y: s.y, dir: s.dir, hits: s.hits, sunk: sunk(s) });

function viewFor(game, seat) {
  const mine = game.boards[seat];
  const enemy = game.boards[1 - seat];
  const view = {
    type: 'bs',
    phase: game.phase,
    turn: game.turn,
    myTurn: !game.finished && game.phase === 'playing' && game.turn === seat,
    ready: game.ready.slice(),
    finished: game.finished,
    winner: game.winner,
    reason: game.reason,
    last: game.last,
    seq: game.seq,
    size: SIZE,
    fleet: FLEET,
    mine: mine ? { ships: mine.ships.map(shipView), shots: mine.shots.map((r) => r.slice()) } : null,
    enemy: null,
  };
  if (enemy && game.phase !== 'placing') {
    view.enemy = {
      shots: enemy.shots.map((r) => r.slice()),
      sunk: enemy.ships.filter(sunk).map(shipView),
      left: FLEET.map((len) => len).reduce((acc, len) => { acc[len] = 0; return acc; }, {}),
    };
    enemy.ships.forEach((s) => { if (!sunk(s)) view.enemy.left[s.len] += 1; });
    // в конце партии раскрываем оставшиеся корабли проигравшего
    if (game.finished) view.enemy.ships = enemy.ships.map(shipView);
  }
  return view;
}

module.exports = {
  SIZE, FLEET, create, actors, apply, autoMove, botMove, forfeit, viewFor, turnSeconds, randomFleet, validateFleet, RuleError,
};
