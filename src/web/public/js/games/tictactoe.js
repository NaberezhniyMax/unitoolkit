import { $, $$, esc } from '../util.js';
import { haptic } from '../tg.js';
import { confetti } from './fx.js';

/* Крестики-нолики против бота. Считается в браузере. Вы - X, бот - O. */

const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

function result(b) {
  for (const [x, y, z] of LINES) if (b[x] && b[x] === b[y] && b[x] === b[z]) return { winner: b[x], line: [x, y, z] };
  return b.every(Boolean) ? { winner: 'draw', line: [] } : null;
}

function minimax(b, turn, depth) {
  const r = result(b);
  if (r) return r.winner === 'O' ? 10 - depth : r.winner === 'X' ? depth - 10 : 0;
  const scores = [];
  b.forEach((cell, i) => {
    if (cell) return;
    b[i] = turn;
    scores.push(minimax(b, turn === 'O' ? 'X' : 'O', depth + 1));
    b[i] = null;
  });
  return turn === 'O' ? Math.max(...scores) : Math.min(...scores);
}

function bestMove(b) {
  let best = -Infinity;
  let moves = [];
  b.forEach((cell, i) => {
    if (cell) return;
    b[i] = 'O';
    const score = minimax(b, 'X', 1);
    b[i] = null;
    if (score > best) { best = score; moves = [i]; } else if (score === best) moves.push(i);
  });
  return moves[Math.floor(Math.random() * moves.length)];
}

function botMove(b, level) {
  const free = b.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0);
  if (level === 'easy' && Math.random() < 0.6) return free[Math.floor(Math.random() * free.length)];
  return bestMove(b);
}

export function renderTicTacToe(content) {
  const game = { board: Array(9).fill(null), over: null, level: 'hard', humanFirst: true, score: { win: 0, lose: 0, draw: 0 }, locked: false, lastMove: -1 };

  content.innerHTML = `
    <div class="game-wrap">
      <div class="opts" role="group" aria-label="Сложность">
        <button class="ch" data-level="easy" aria-pressed="false">Лёгкий</button>
        <button class="ch" data-level="hard" aria-pressed="true">Сложный</button>
      </div>
      <div class="ttt" id="ttt"></div>
      <div class="wmsg" id="ttt-msg" role="status" aria-live="polite"></div>
      <div class="wstats" id="ttt-score"></div>
      <button class="btn alt" id="ttt-new">Новая партия</button>
    </div>`;

  const draw = () => {
    const winLine = game.over?.line || [];
    $('#ttt', content).innerHTML = game.board.map((cell, i) => `
      <button class="cell ${cell ? cell.toLowerCase() : ''} ${i === game.lastMove ? 'pop' : ''} ${winLine.includes(i) ? 'win' : ''}" data-cell="${i}" ${cell || game.over || game.locked ? 'disabled' : ''} aria-label="Клетка ${i + 1}${cell ? `: ${cell}` : ''}">${esc(cell || '')}</button>`).join('');
    $('#ttt-score', content).innerHTML = `<div><b>${game.score.win}</b><small>Победы</small></div><div><b>${game.score.draw}</b><small>Ничьи</small></div><div><b>${game.score.lose}</b><small>Поражения</small></div>`;
    $('#ttt-msg', content).textContent = game.over
      ? ({ X: 'Вы выиграли! 🎉', O: 'Бот выиграл.', draw: 'Ничья.' }[game.over.winner])
      : (game.locked ? 'Бот думает…' : 'Ваш ход (X)');
  };

  const checkEnd = () => {
    game.over = result(game.board);
    if (!game.over) return false;
    if (game.over.winner === 'X') game.score.win += 1; else if (game.over.winner === 'O') game.score.lose += 1; else game.score.draw += 1;
    haptic(game.over.winner === 'X' ? 'success' : game.over.winner === 'O' ? 'error' : 'warning');
    if (game.over.winner === 'X') setTimeout(() => confetti($('.game-wrap', content), { count: 40 }), 120);
    return true;
  };

  const botTurn = () => {
    game.locked = true;
    draw();
    setTimeout(() => {
      if (!content.isConnected) return;
      game.lastMove = botMove(game.board, game.level);
      game.board[game.lastMove] = 'O';
      game.locked = false;
      checkEnd();
      draw();
    }, 380);
  };

  const reset = () => {
    game.board = Array(9).fill(null);
    game.over = null;
    game.locked = false;
    game.lastMove = -1;
    if (!game.humanFirst) botTurn(); else draw();
  };

  content.addEventListener('click', (e) => {
    const cell = e.target.closest('[data-cell]');
    if (cell && !game.over && !game.locked) {
      const i = Number(cell.dataset.cell);
      if (game.board[i]) return;
      game.board[i] = 'X';
      game.lastMove = i;
      haptic('light');
      if (checkEnd()) draw(); else botTurn();
      return;
    }
    const level = e.target.closest('[data-level]');
    if (level) {
      game.level = level.dataset.level;
      $$('[data-level]', content).forEach((b) => b.setAttribute('aria-pressed', String(b === level)));
    }
  });
  $('#ttt-new', content).onclick = () => { game.humanFirst = !game.humanFirst; reset(); };

  draw();
}
