const { RuleError } = require('./common');

/* Русские шашки на двоих (8x8, тёмные клетки). Комнаты, таймеры, ставки, реванш - в pvp/rooms.js.
   Правила: обычная шашка ходит вперёд на 1 клетку, бьёт во все стороны; дамка ходит и бьёт по диагонали на любое
   расстояние; бить обязательно (выбирать можно любую цепочку, но брать надо до конца); шашка, дошедшая во время боя до
   последней горизонтали, становится дамкой и продолжает бой как дамка; побитые фигуры снимаются после хода и дважды
   не берутся. Проигрывает тот, у кого нет фигур или ходов. Ничья: троекратное повторение или 15 ходов подряд (по 30
   полуходов) одними дамками без взятий. Клетка = row * 8 + col; белые внизу (row 7) и ходят вверх (row уменьшается). */

const W = 8;
const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const QUIET_LIMIT = 30; // полуходов дамок без взятий -> ничья
const dark = (r, c) => (r + c) % 2 === 1;
const inside = (r, c) => r >= 0 && r < W && c >= 0 && c < W;
const rowOf = (i) => i >> 3;
const colOf = (i) => i & 7;
const idx = (r, c) => r * W + c;

const sideOf = (p) => (p === 'w' || p === 'W' ? 'w' : p === 'b' || p === 'B' ? 'b' : null);
const isKing = (p) => p === 'W' || p === 'B';
const enemyOf = (side) => (side === 'w' ? 'b' : 'w');
const promoRow = (side) => (side === 'w' ? 0 : W - 1);

function initialBoard() {
  const board = Array(64).fill(null);
  for (let r = 0; r < W; r += 1) {
    for (let c = 0; c < W; c += 1) {
      if (!dark(r, c)) continue;
      if (r < 3) board[idx(r, c)] = 'b';
      else if (r > 4) board[idx(r, c)] = 'w';
    }
  }
  return board;
}

/* ---------------------------------------------------------------- генерация ходов */

/**
 * Полные цепочки взятий для фигуры на from. captured - уже побитые в этой цепочке (остаются на доске как препятствия).
 * Возвращает [{ path, captures, promoted }]; пусто, если бить нечем.
 */
function captureChains(board, from, side, startKing) {
  const chains = [];

  const dfs = (pos, king, path, captures, promoted) => {
    let extended = false;
    for (const [dr, dc] of DIRS) {
      let r = rowOf(pos) + dr;
      let c = colOf(pos) + dc;

      if (king) {
        // дамка: скользим по пустым, первая занятая клетка должна быть чужой непобитой фигурой
        while (inside(r, c) && board[idx(r, c)] === null) { r += dr; c += dc; }
        if (!inside(r, c)) continue; // eslint-disable-line no-continue
        const victim = idx(r, c);
        if (sideOf(board[victim]) !== enemyOf(side) || captures.includes(victim)) continue; // eslint-disable-line no-continue
        const landings = [];
        let lr = r + dr; let lc = c + dc;
        while (inside(lr, lc) && board[idx(lr, lc)] === null) { landings.push(idx(lr, lc)); lr += dr; lc += dc; }
        if (!landings.length) continue; // eslint-disable-line no-continue
        // Если с какой-то клетки приземления бой продолжается, остановиться на клетке без продолжения нельзя.
        const nextCaps = [...captures, victim];
        const continuing = landings.filter((l) => hasCapture(board, l, side, true, nextCaps));
        const options = continuing.length ? continuing : landings;
        extended = true;
        options.forEach((l) => dfs(l, true, [...path, l], nextCaps, promoted));
      } else {
        const victim = idx(r, c);
        if (!inside(r, c) || sideOf(board[victim]) !== enemyOf(side) || captures.includes(victim)) continue; // eslint-disable-line no-continue
        const lr = r + dr; const lc = c + dc;
        if (!inside(lr, lc) || board[idx(lr, lc)] !== null) continue; // eslint-disable-line no-continue
        const land = idx(lr, lc);
        extended = true;
        const becomesKing = lr === promoRow(side);
        dfs(land, becomesKing, [...path, land], [...captures, victim], promoted || becomesKing);
      }
    }
    if (!extended && captures.length) chains.push({ path, captures, promoted });
  };

  // Начальная клетка фигуры освобождается: на доске она не мешает проходу, но пока фигура "в пути"
  const saved = board[from];
  board[from] = null;
  dfs(from, startKing, [from], [], false);
  board[from] = saved;
  return chains;
}

function hasCapture(board, pos, side, king, captures) {
  for (const [dr, dc] of DIRS) {
    let r = rowOf(pos) + dr;
    let c = colOf(pos) + dc;
    if (king) {
      while (inside(r, c) && board[idx(r, c)] === null) { r += dr; c += dc; }
      if (!inside(r, c)) continue; // eslint-disable-line no-continue
      const victim = idx(r, c);
      if (sideOf(board[victim]) !== enemyOf(side) || captures.includes(victim)) continue; // eslint-disable-line no-continue
      const lr = r + dr; const lc = c + dc;
      if (inside(lr, lc) && board[idx(lr, lc)] === null) return true;
    } else {
      const victim = idx(r, c);
      if (!inside(r, c) || sideOf(board[victim]) !== enemyOf(side) || captures.includes(victim)) continue; // eslint-disable-line no-continue
      const lr = r + dr; const lc = c + dc;
      if (inside(lr, lc) && board[idx(lr, lc)] === null) return true;
    }
  }
  return false;
}

/** Все допустимые ходы стороны: [{ path, captures, promoted }]. Если можно бить - только взятия. */
function legalMoves(board, side) {
  const captures = [];
  const quiet = [];
  for (let i = 0; i < 64; i += 1) {
    const piece = board[i];
    if (sideOf(piece) !== side) continue; // eslint-disable-line no-continue
    const king = isKing(piece);
    captureChains(board, i, side, king).forEach((chain) => captures.push(chain));
    if (captures.length) continue; // eslint-disable-line no-continue
    const r = rowOf(i); const c = colOf(i);
    if (king) {
      for (const [dr, dc] of DIRS) {
        let nr = r + dr; let nc = c + dc;
        while (inside(nr, nc) && board[idx(nr, nc)] === null) { quiet.push({ path: [i, idx(nr, nc)], captures: [], promoted: false }); nr += dr; nc += dc; }
      }
    } else {
      const dr = side === 'w' ? -1 : 1;
      for (const dc of [-1, 1]) {
        const nr = r + dr; const nc = c + dc;
        if (inside(nr, nc) && board[idx(nr, nc)] === null) quiet.push({ path: [i, idx(nr, nc)], captures: [], promoted: nr === promoRow(side) });
      }
    }
  }
  return captures.length ? captures : quiet;
}

/** Применяет ход к доске (на месте). */
function applyMove(board, move) {
  const from = move.path[0];
  const to = move.path[move.path.length - 1];
  const piece = board[from];
  const side = sideOf(piece);
  board[from] = null;
  move.captures.forEach((i) => { board[i] = null; });
  board[to] = isKing(piece) || move.promoted || rowOf(to) === promoRow(side) ? side.toUpperCase() : piece;
}

/* ---------------------------------------------------------------- состояние партии */

const boardKey = (board, turn) => `${board.map((p) => p || '.').join('')}${turn}`;

/** first - место, которое играет белыми и ходит первым. */
function create(seatCount, rng, { first = 0 } = {}) {
  const board = initialBoard();
  const turn = 'w';
  return {
    board, turn, first, finished: false, winner: null, reason: null, seq: 0, last: null, quiet: 0,
    seen: { [boardKey(board, turn)]: 1 }, skill: 'hard', legal: legalMoves(board, turn),
  };
}

const colorOfSeat = (game, seat) => (seat === game.first ? 'w' : 'b');
const seatOfColor = (game, color) => (color === 'w' ? game.first : 1 - game.first);

function actors(game) { return game.finished ? [] : [seatOfColor(game, game.turn)]; }
function turnSeconds() { return 60; }

function finish(game, winnerSeat, reason) {
  game.finished = true;
  game.winner = winnerSeat;
  game.reason = reason;
  game.legal = [];
}

function apply(game, seat, action) {
  if (game.finished) throw new RuleError('Партия уже окончена.');
  if (action.type !== 'move') throw new RuleError('Неизвестное действие.');
  if (seat !== seatOfColor(game, game.turn)) throw new RuleError('Сейчас ход соперника.');
  const path = Array.isArray(action.path) ? action.path.map(Number) : [];
  if (path.length < 2 || path.some((i) => !Number.isInteger(i) || i < 0 || i > 63)) throw new RuleError('Некорректный ход.');

  const move = game.legal.find((m) => m.path.length === path.length && m.path.every((p, k) => p === path[k]));
  if (!move) {
    const mustCapture = game.legal.some((m) => m.captures.length);
    throw new RuleError(mustCapture ? 'Нужно бить: взятие обязательно.' : 'Так ходить нельзя.');
  }

  const mover = game.board[move.path[0]];
  applyMove(game.board, move);
  game.last = { path: move.path.slice(), captures: move.captures.slice() };
  game.seq += 1;
  game.quiet = move.captures.length || !isKing(mover) ? 0 : game.quiet + 1;

  const next = enemyOf(game.turn);
  game.turn = next;
  game.legal = legalMoves(game.board, next);

  if (!game.legal.length) {
    const noPieces = !game.board.some((p) => sideOf(p) === next);
    finish(game, seat, noPieces ? 'captured' : 'blocked');
    return;
  }
  const key = boardKey(game.board, next);
  game.seen[key] = (game.seen[key] || 0) + 1;
  if (game.seen[key] >= 3) finish(game, -1, 'repetition');
  else if (game.quiet >= QUIET_LIMIT) finish(game, -1, 'quiet');
}

function autoMove(game, seat) {
  if (game.finished || seat !== seatOfColor(game, game.turn) || !game.legal.length) return null;
  const m = game.legal[Math.floor(Math.random() * game.legal.length)];
  return { type: 'move', path: m.path };
}

function forfeit(game, seat, reason = 'left') {
  if (game.finished) return;
  finish(game, 1 - seat, reason);
  game.seq += 1;
}

function viewFor(game, seat) {
  const myColor = seat >= 0 ? colorOfSeat(game, seat) : 'w';
  const mine = !game.finished && seat >= 0 && colorOfSeat(game, seat) === game.turn;
  return {
    type: 'ck',
    board: game.board.map((p) => p || ''),
    myColor,
    turn: game.turn,
    myTurn: mine,
    legal: mine ? game.legal.map((m) => m.path) : [],
    mustCapture: mine && game.legal.some((m) => m.captures.length),
    last: game.last,
    finished: game.finished,
    winner: game.winner,
    reason: game.reason,
    seq: game.seq,
    counts: { w: game.board.filter((p) => sideOf(p) === 'w').length, b: game.board.filter((p) => sideOf(p) === 'b').length },
    marks: [colorOfSeat(game, 0) === 'w' ? 'W' : 'B', colorOfSeat(game, 1) === 'w' ? 'W' : 'B'],
  };
}

/* ---------------------------------------------------------------- бот */

const PIECE_VALUE = { man: 100, king: 320 };

/** Оценка с точки зрения стороны side: материал, продвижение шашек, центр, защита последней горизонтали. */
function evaluate(board, side) {
  let score = 0;
  for (let i = 0; i < 64; i += 1) {
    const p = board[i];
    if (!p) continue; // eslint-disable-line no-continue
    const s = sideOf(p);
    const sign = s === side ? 1 : -1;
    const r = rowOf(i); const c = colOf(i);
    let v;
    if (isKing(p)) {
      v = PIECE_VALUE.king + (3 - Math.min(Math.abs(r - 3.5), Math.abs(c - 3.5)) * 0.8);
    } else {
      const advance = s === 'w' ? 7 - r : r; // 0..7
      v = PIECE_VALUE.man + advance * 5 + (c === 0 || c === 7 ? -2 : 0) + ((advance === 0) ? 6 : 0); // нетронутый ряд защищает
      if (c >= 2 && c <= 5 && r >= 2 && r <= 5) v += 3;
    }
    score += sign * v;
  }
  return score;
}

function search(board, side, depth, alpha, beta, root, deadline) {
  const moves = legalMoves(board, side);
  if (!moves.length) return -100000 - depth; // нет ходов - проигрыш (раньше = хуже)
  if (depth === 0) return evaluate(board, root);
  if (deadline && Date.now() > deadline) throw new Error('timeout');
  // порядок: взятия с большим числом побитых первыми
  moves.sort((a, b) => b.captures.length - a.captures.length);
  const maximizing = side === root;
  let best = maximizing ? -Infinity : Infinity;
  for (const m of moves) {
    const copy = board.slice();
    applyMove(copy, m);
    // продлеваем поиск на взятия: не обрываем разговор посреди размена
    const d = m.captures.length && depth === 1 ? 1 : depth - 1;
    const v = search(copy, enemyOf(side), d, alpha, beta, root, deadline);
    if (maximizing) { best = Math.max(best, v); alpha = Math.max(alpha, v); } else { best = Math.min(best, v); beta = Math.min(beta, v); }
    if (beta <= alpha) break;
  }
  return best;
}

const SKILL = {
  easy: { depth: 1, blunder: 0.35, ms: 150 },
  medium: { depth: 4, blunder: 0.08, ms: 400 },
  hard: { depth: 8, blunder: 0, ms: 900 },
};

/** Ход бота: отыгрывает уровень сложности. Возвращает { type, path } или null. */
function botMove(game, seat, rng = Math.random) {
  if (game.finished || seat !== seatOfColor(game, game.turn) || !game.legal.length) return null;
  const level = SKILL[game.skill] || SKILL.hard;
  const side = game.turn;
  if (game.legal.length === 1) return { type: 'move', path: game.legal[0].path };
  if (rng() < level.blunder) return { type: 'move', path: game.legal[Math.floor(rng() * game.legal.length)].path };

  const deadline = Date.now() + level.ms;
  let bestMoves = null;
  // итеративное углубление: берём результат последней полностью просчитанной глубины
  for (let depth = 1; depth <= level.depth; depth += 1) {
    try {
      const scored = game.legal.map((m) => {
        const copy = game.board.slice();
        applyMove(copy, m);
        return { m, v: search(copy, enemyOf(side), depth - 1, -Infinity, Infinity, side, deadline) };
      });
      const top = Math.max(...scored.map((s) => s.v));
      bestMoves = scored.filter((s) => s.v >= top - (level === SKILL.easy ? 25 : 0)).map((s) => s.m);
    } catch (err) {
      if (err.message === 'timeout') break;
      throw err;
    }
  }
  const pool = bestMoves && bestMoves.length ? bestMoves : game.legal;
  return { type: 'move', path: pool[Math.floor(rng() * pool.length)].path };
}

module.exports = {
  create, actors, apply, autoMove, forfeit, viewFor, turnSeconds, botMove, RuleError,
  _legalMoves: legalMoves, _initialBoard: initialBoard, _applyMove: applyMove, _evaluate: evaluate, idx,
};
