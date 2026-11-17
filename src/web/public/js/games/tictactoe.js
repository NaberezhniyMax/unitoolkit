import { $, $$, esc } from '../util.js';
import { haptic } from '../tg.js';
import { confetti } from './fx.js';
import { registerPvpGame, renderPvpMenu } from './pvp.js';

/* Крестики-нолики: против бота (считается в браузере) или с другом по ссылке (комната на сервере, см. pvp.js).
   Против бота вы - X, бот - O. В онлайн-партии крестики ходят первыми, и очерёдность меняется с каждым реваншем. */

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

/* ------------------------------------------------------------ игра с ботом */

function mountBotGame(host) {
  const game = { board: Array(9).fill(null), over: null, level: 'hard', humanFirst: true, score: { win: 0, lose: 0, draw: 0 }, locked: false, lastMove: -1 };

  host.innerHTML = `
    <div class="ttt-pane">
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
    $('#ttt', host).innerHTML = game.board.map((cell, i) => `
      <button class="cell ${cell ? cell.toLowerCase() : ''} ${i === game.lastMove ? 'pop' : ''} ${winLine.includes(i) ? 'win' : ''}" data-cell="${i}" ${cell || game.over || game.locked ? 'disabled' : ''} aria-label="Клетка ${i + 1}${cell ? `: ${cell}` : ''}">${esc(cell || '')}</button>`).join('');
    $('#ttt-score', host).innerHTML = `<div><b>${game.score.win}</b><small>Победы</small></div><div><b>${game.score.draw}</b><small>Ничьи</small></div><div><b>${game.score.lose}</b><small>Поражения</small></div>`;
    $('#ttt-msg', host).textContent = game.over
      ? ({ X: 'Вы выиграли! 🎉', O: 'Бот выиграл.', draw: 'Ничья.' }[game.over.winner])
      : (game.locked ? 'Бот думает…' : 'Ваш ход (X)');
  };

  const checkEnd = () => {
    game.over = result(game.board);
    if (!game.over) return false;
    if (game.over.winner === 'X') game.score.win += 1; else if (game.over.winner === 'O') game.score.lose += 1; else game.score.draw += 1;
    haptic(game.over.winner === 'X' ? 'success' : game.over.winner === 'O' ? 'error' : 'warning');
    if (game.over.winner === 'X') setTimeout(() => confetti($('.ttt-pane', host), { count: 40 }), 120);
    return true;
  };

  const botTurn = () => {
    game.locked = true;
    draw();
    setTimeout(() => {
      if (!host.isConnected) return;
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

  host.addEventListener('click', (e) => {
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
      $$('[data-level]', host).forEach((b) => b.setAttribute('aria-pressed', String(b === level)));
    }
  });
  $('#ttt-new', host).onclick = () => { game.humanFirst = !game.humanFirst; reset(); };

  draw();
}

/* ------------------------------------------------------------- экран игры */

export function renderTicTacToe(content) {
  let mode = 'bot';
  let stop = null;

  content.innerHTML = `
    <div class="game-wrap">
      <div class="seg" role="tablist" aria-label="Режим игры">
        <button role="tab" data-mode="bot" aria-selected="true">🤖 С ботом</button>
        <button role="tab" data-mode="friend" aria-selected="false">👥 С другом</button>
      </div>
      <div id="ttt-mode"></div>
    </div>`;

  const show = () => {
    stop?.();
    stop = null;
    $$('[data-mode]', content).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === mode)));
    const pane = document.createElement('div'); // новый контейнер на режим: старые обработчики уходят вместе с ним
    $('#ttt-mode', content).replaceChildren(pane);
    if (mode === 'bot') mountBotGame(pane); else stop = renderPvpMenu(pane, 'ttt');
  };

  $$('[data-mode]', content).forEach((b) => { b.onclick = () => { if (mode !== b.dataset.mode) { mode = b.dataset.mode; show(); } }; });
  show();
}

/* ---------------------------------------------------------- игра по сети */

registerPvpGame('ttt', {
  mount({ host, send }) {
    host.innerHTML = '<div class="ttt-pane"><div class="ttt" id="ttt"></div><div class="wmsg" id="ttt-msg" role="status" aria-live="polite"></div></div>';
    let lastSeq = -1;

    return {
      update(g, room) {
        // новая партия (реванш): счётчик ходов начинается заново
        if (g.seq < lastSeq) lastSeq = -1;
        const me = room.mySeat;
        const fresh = g.seq !== lastSeq;
        $('#ttt', host).innerHTML = g.board.map((cell, i) => `
          <button class="cell ${cell ? cell.toLowerCase() : ''} ${fresh && i === g.last ? 'pop' : ''} ${g.line.includes(i) ? 'win' : ''}" data-cell="${i}" ${cell || g.finished || !g.myTurn ? 'disabled' : ''} aria-label="Клетка ${i + 1}${cell ? `: ${cell}` : ''}">${esc(cell || '')}</button>`).join('');
        $$('[data-cell]', host).forEach((b) => { b.onclick = () => { haptic('light'); send({ type: 'move', cell: Number(b.dataset.cell) }); }; });
        if (fresh && g.last >= 0 && g.board[g.last] && g.board[g.last] !== g.marks[me]) haptic('light');
        lastSeq = g.seq;

        const mine = g.marks[me];
        $('#ttt-msg', host).textContent = g.finished ? '' : (g.myTurn ? `Ваш ход (${mine})` : `Ход соперника (${g.marks[1 - me]})…`);
      },
    };
  },

  endText(g, room) {
    const me = room.mySeat;
    if (g.winner === -1) return { text: 'Ничья.', kind: 'draw' };
    if (g.winner === me) {
      return { text: g.reason === 'left' ? 'Соперник вышел - победа за вами!' : g.reason === 'timeout' ? 'Соперник не отвечает - победа за вами!' : 'Вы выиграли! 🎉', kind: 'win' };
    }
    return { text: g.reason === 'timeout' ? 'Время вышло - победа соперника.' : 'Соперник выиграл.', kind: 'lose' };
  },
});
