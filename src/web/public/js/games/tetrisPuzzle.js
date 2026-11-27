import { $ } from '../util.js';
import { haptic } from '../tg.js';
import { confetti, floatText } from './fx.js';

/* Тетрис-пазл: поле 10×10 без падения. Три фигуры в лотке - перетащите любую на поле; заполненные строки и столбцы
   сгорают. Фигуры кончились - выдаются три новые. Игра заканчивается, когда ни одна из оставшихся не помещается.
   Состояние только в браузере, хранится лишь рекорд (localStorage). */

export const N = 10;
export const BEST_KEY = 'toolkit.tetrispuzzle.best';
const TRAY_SIZE = 3;
const LIFT_PX = 56; // фигура держится выше пальца, чтобы её не закрывал палец

const BASES = [
  ['#'], ['##'], ['###'], ['####'], ['#####'],
  ['##', '##'], ['###', '###', '###'], ['##', '##', '##'],
  ['#.', '##'], ['#..', '#..', '###'],
  ['###', '.#.'], ['##.', '.##'], ['.##', '##.'],
  ['#.', '#.', '##'], ['.#', '.#', '##'],
];
export const COLORS = ['#FF5C5C', '#FF9F1A', '#F5C518', '#34C759', '#2EC4E6', '#2589F4', '#A855F7', '#FF6FB5'];

const parse = (rows) => rows.flatMap((line, r) => [...line].map((ch, c) => (ch === '#' ? [r, c] : null)).filter(Boolean));
const normalize = (cells) => {
  const minR = Math.min(...cells.map(([r]) => r));
  const minC = Math.min(...cells.map(([, c]) => c));
  return cells.map(([r, c]) => [r - minR, c - minC]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
};
const rotate = (cells) => normalize(cells.map(([r, c]) => [c, -r]));

/** Все различные повороты фигуры: у квадрата один, у палочки два, у L четыре. */
export function orientations(cells) {
  const seen = new Map();
  let current = normalize(cells);
  for (let i = 0; i < 4; i += 1) {
    seen.set(JSON.stringify(current), current);
    current = rotate(current);
  }
  return [...seen.values()];
}

export const SHAPE_GROUPS = BASES.map((rows) => orientations(parse(rows)));

export const emptyBoard = () => Array.from({ length: N }, () => Array(N).fill(null));
export const sizeOf = (cells) => ({ h: Math.max(...cells.map(([r]) => r)) + 1, w: Math.max(...cells.map(([, c]) => c)) + 1 });

export function fits(board, cells, r0, c0) {
  return cells.every(([r, c]) => {
    const y = r0 + r;
    const x = c0 + c;
    return y >= 0 && x >= 0 && y < N && x < N && board[y][x] === null;
  });
}

/** Полные строки и столбцы (индексы) - проверяются ДО очистки, поэтому пересечения сгорают вместе. */
export function findClears(board) {
  const rows = [];
  const cols = [];
  for (let i = 0; i < N; i += 1) {
    if (board[i].every((cell) => cell !== null)) rows.push(i);
    if (board.every((row) => row[i] !== null)) cols.push(i);
  }
  return { rows, cols };
}

export function applyClears(board, { rows, cols }) {
  rows.forEach((r) => { for (let c = 0; c < N; c += 1) board[r][c] = null; });
  cols.forEach((c) => { for (let r = 0; r < N; r += 1) board[r][c] = null; });
}

export function canPlaceAnywhere(board, cells) {
  for (let r = 0; r < N; r += 1) for (let c = 0; c < N; c += 1) if (fits(board, cells, r, c)) return true;
  return false;
}

export const hasMove = (board, tray) => tray.some((piece) => piece && canPlaceAnywhere(board, piece.cells));

/** Очки за ход: клетки фигуры + 10·n² за n сгоревших линий + бонус за серию ходов подряд со сгоранием. */
export function scoreFor(cellsPlaced, linesCleared, streak) {
  if (!linesCleared) return cellsPlaced;
  return cellsPlaced + 10 * linesCleared * linesCleared + (streak > 1 ? 10 * (streak - 1) : 0);
}

const randomPiece = () => {
  const index = Math.floor(Math.random() * SHAPE_GROUPS.length);
  const group = SHAPE_GROUPS[index];
  return { cells: group[Math.floor(Math.random() * group.length)], color: COLORS[index % COLORS.length] };
};

const readBest = () => { try { return Number(localStorage.getItem(BEST_KEY)) || 0; } catch (err) { return 0; } };
const writeBest = (value) => { try { localStorage.setItem(BEST_KEY, String(value)); } catch (err) { /* без сохранения */ } };

export function startPuzzle(content, { onMenu }) {
  let board = emptyBoard();
  let tray = [];
  let score = 0;
  let best = readBest();
  let streak = 0;
  let over = false;
  let drag = null;
  let alive = true;

  content.innerHTML = `
    <div class="game-wrap">
      <div class="tt-top">
        <button class="btn alt small" id="bp-menu">← Режимы</button>
        <div class="g2048-head">
          <div class="g2048-score"><small>Счёт</small><b id="bp-score">0</b></div>
          <div class="g2048-score"><small>Рекорд</small><b id="bp-best">0</b></div>
        </div>
      </div>
      <p class="note game-hint">Перетащите фигуру на поле. Заполненные строки и столбцы сгорают - чем больше линий за раз, тем больше очков.</p>
      <div class="bp-boardwrap">
        <div class="bp-board" id="bp-board">${'<i class="bp-cell"></i>'.repeat(N * N)}</div>
        <div class="g2048-over" id="bp-over" hidden></div>
      </div>
      <div class="bp-tray" id="bp-tray"></div>
    </div>`;

  const boardEl = $('#bp-board', content);
  const cellEls = [...boardEl.children];
  const trayEl = $('#bp-tray', content);
  const overlay = $('#bp-over', content);

  const cellAt = (r, c) => cellEls[r * N + c];

  function paintBoard(highlight = null) {
    for (let r = 0; r < N; r += 1) {
      for (let c = 0; c < N; c += 1) {
        const el = cellAt(r, c);
        const color = board[r][c];
        el.className = color ? 'bp-cell on' : 'bp-cell';
        el.style.background = color || '';
        el.style.removeProperty('--gc');
      }
    }
    if (highlight) {
      highlight.cells.forEach(([r, c]) => {
        const el = cellAt(r, c);
        el.classList.add('ghost');
        el.style.setProperty('--gc', highlight.color);
      });
      highlight.will.forEach(([r, c]) => cellAt(r, c).classList.add('will'));
    }
  }

  function paintTray() {
    trayEl.innerHTML = tray.map((piece, i) => {
      if (!piece) return '<div class="bp-slot empty"></div>';
      const { w, h } = sizeOf(piece.cells);
      const filled = new Set(piece.cells.map(([r, c]) => `${r},${c}`));
      const cells = [];
      for (let r = 0; r < h; r += 1) for (let c = 0; c < w; c += 1) cells.push(filled.has(`${r},${c}`) ? `<i style="background:${piece.color}"></i>` : '<i class="blank"></i>');
      return `<div class="bp-slot" data-i="${i}"><div class="bp-piece" style="grid-template-columns:repeat(${w},var(--pc))">${cells.join('')}</div></div>`;
    }).join('');
  }

  function paintStats() {
    $('#bp-score', content).textContent = score;
    $('#bp-best', content).textContent = best;
  }

  function refill() {
    tray = Array.from({ length: TRAY_SIZE }, randomPiece);
    paintTray();
  }

  function finish() {
    over = true;
    haptic('error');
    overlay.innerHTML = `<b>Места нет</b><span>Счёт: ${score}</span><button class="btn" id="bp-again">Ещё раз</button>`;
    overlay.hidden = false;
    $('#bp-again', content).onclick = reset;
  }

  function reset() {
    board = emptyBoard();
    score = 0;
    streak = 0;
    over = false;
    overlay.hidden = true;
    paintBoard();
    paintStats();
    refill();
  }

  /* ----- перетаскивание ----- */
  const geometry = () => {
    const a = cellEls[0].getBoundingClientRect();
    const b = cellEls[1].getBoundingClientRect();
    return { left: a.left, top: a.top, size: a.width, pitch: b.left - a.left };
  };

  function target(e) {
    const { left, top, pitch } = drag.geo;
    const floatLeft = e.clientX - drag.floatW / 2;
    const floatTop = e.clientY - drag.floatH - LIFT_PX;
    drag.float.style.transform = `translate(${floatLeft}px, ${floatTop}px)`;
    const c0 = Math.round((floatLeft - left) / pitch);
    const r0 = Math.round((floatTop - top) / pitch);
    return { r0, c0, ok: fits(board, drag.piece.cells, r0, c0) };
  }

  function preview(t) {
    if (!t.ok) { paintBoard(); return; }
    const placed = drag.piece.cells.map(([r, c]) => [t.r0 + r, t.c0 + c]);
    const trial = board.map((row) => row.slice());
    placed.forEach(([r, c]) => { trial[r][c] = drag.piece.color; });
    const { rows, cols } = findClears(trial);
    const will = [];
    rows.forEach((r) => { for (let c = 0; c < N; c += 1) will.push([r, c]); });
    cols.forEach((c) => { for (let r = 0; r < N; r += 1) will.push([r, c]); });
    paintBoard({ cells: placed, color: drag.piece.color, will });
  }

  function endDrag() {
    if (!drag) return;
    drag.float.remove();
    drag.slot.classList.remove('lifted');
    drag = null;
    paintBoard();
  }

  function place(index, r0, c0) {
    const piece = tray[index];
    piece.cells.forEach(([r, c]) => { board[r0 + r][c0 + c] = piece.color; });
    tray[index] = null;
    const clears = findClears(board);
    const lines = clears.rows.length + clears.cols.length;
    streak = lines ? streak + 1 : 0;
    const gained = scoreFor(piece.cells.length, lines, streak);
    score += gained;
    if (score > best) { best = score; writeBest(best); }

    if (lines) {
      // Сначала подсветка сгорающих клеток, потом очистка.
      paintBoard();
      clears.rows.forEach((r) => { for (let c = 0; c < N; c += 1) cellAt(r, c).classList.add('pop'); });
      clears.cols.forEach((c) => { for (let r = 0; r < N; r += 1) cellAt(r, c).classList.add('pop'); });
      applyClears(board, clears);
      setTimeout(() => { if (alive) paintBoard(); }, 200);
      floatText($('.game-wrap', content), `+${gained}`, 'good');
      haptic(lines > 1 ? 'success' : 'medium');
      if (lines >= 3) confetti($('.game-wrap', content), { count: 30 });
    } else {
      paintBoard();
      haptic('light');
    }

    paintStats();
    if (tray.every((p) => p === null)) refill(); else paintTray();
    if (!hasMove(board, tray)) finish();
  }

  trayEl.addEventListener('pointerdown', (e) => {
    const slot = e.target.closest('.bp-slot[data-i]');
    if (!slot || over || drag) return;
    const index = Number(slot.dataset.i);
    const piece = tray[index];
    if (!piece) return;
    e.preventDefault();

    const geo = geometry();
    const { w, h } = sizeOf(piece.cells);
    const gap = geo.pitch - geo.size;
    const filled = new Set(piece.cells.map(([r, c]) => `${r},${c}`));
    const float = document.createElement('div');
    float.className = 'bp-float';
    float.style.gridTemplateColumns = `repeat(${w}, ${geo.size}px)`;
    float.style.gap = `${gap}px`;
    for (let r = 0; r < h; r += 1) {
      for (let c = 0; c < w; c += 1) {
        const cell = document.createElement('i');
        if (filled.has(`${r},${c}`)) cell.style.background = piece.color; else cell.className = 'blank';
        float.appendChild(cell);
      }
    }
    document.body.appendChild(float);

    drag = { index, piece, slot, float, geo, floatW: w * geo.size + (w - 1) * gap, floatH: h * geo.size + (h - 1) * gap, last: null };
    slot.classList.add('lifted');
    slot.setPointerCapture(e.pointerId);
    haptic('light');
    drag.last = target(e);
    preview(drag.last);
  });

  trayEl.addEventListener('pointermove', (e) => {
    if (!drag) return;
    drag.last = target(e);
    preview(drag.last);
  });

  trayEl.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const t = target(e);
    const { index } = drag;
    endDrag();
    if (t.ok) place(index, t.r0, t.c0);
  });
  trayEl.addEventListener('pointercancel', endDrag);

  $('#bp-menu', content).onclick = () => onMenu();

  paintBoard();
  paintStats();
  refill();

  return {
    stop() {
      alive = false;
      endDrag();
    },
  };
}
