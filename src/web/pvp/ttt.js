const { RuleError } = require('./common');

/* Крестики-нолики на двоих: правила и представление. Комнаты и таймеры - в pvp/rooms.js.
   Интерфейс движка общий для всех игр комнаты: create, actors, apply, viewFor, autoMove, turnSeconds, forfeit. */

const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

/** first - место, которое ходит первым (оно играет крестиками). */
function create(seatCount, rng, { first = 0 } = {}) {
  return {
    board: Array(9).fill(null), turn: first, first, finished: false, winner: null, line: [], last: -1, reason: null, seq: 0,
  };
}

const markOf = (game, seat) => (seat === game.first ? 'X' : 'O');

function actors(game) { return game.finished ? [] : [game.turn]; }

function turnSeconds() { return 30; }

function result(board) {
  for (const line of LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return { mark: board[a], line };
  }
  return board.every(Boolean) ? { mark: 'draw', line: [] } : null;
}

function apply(game, seat, action) {
  if (game.finished) throw new RuleError('Партия уже окончена.');
  if (action.type !== 'move') throw new RuleError('Неизвестное действие.');
  if (seat !== game.turn) throw new RuleError('Сейчас ход соперника.');
  const cell = Number(action.cell);
  if (!Number.isInteger(cell) || cell < 0 || cell > 8) throw new RuleError('Некорректная клетка.');
  if (game.board[cell]) throw new RuleError('Клетка занята.');

  game.board[cell] = markOf(game, seat);
  game.last = cell;
  game.seq += 1;
  const res = result(game.board);
  if (res) {
    game.finished = true;
    game.line = res.line;
    game.winner = res.mark === 'draw' ? -1 : seat;
    game.reason = res.mark === 'draw' ? 'draw' : 'line';
  } else {
    game.turn = 1 - seat;
  }
}

function autoMove(game, seat) {
  if (game.finished || seat !== game.turn) return null;
  const free = game.board.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0);
  if (!free.length) return null;
  return { type: 'move', cell: free[Math.floor(Math.random() * free.length)] };
}

function forfeit(game, seat, reason = 'left') {
  if (game.finished) return;
  game.finished = true;
  game.winner = 1 - seat;
  game.reason = reason;
  game.seq += 1;
}

function viewFor(game, seat) {
  return {
    type: 'ttt',
    board: game.board.slice(),
    marks: [markOf(game, 0), markOf(game, 1)],
    turn: game.turn,
    last: game.last,
    line: game.line,
    finished: game.finished,
    winner: game.winner,
    reason: game.reason,
    seq: game.seq,
    myTurn: !game.finished && game.turn === seat,
  };
}

module.exports = { create, actors, apply, autoMove, forfeit, viewFor, turnSeconds, RuleError, _result: result };
