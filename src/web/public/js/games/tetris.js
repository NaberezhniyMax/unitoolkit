import { $ } from '../util.js';
import { haptic } from '../tg.js';
import { confetti } from './fx.js';
import { startPuzzle, BEST_KEY as PUZZLE_BEST_KEY } from './tetrisPuzzle.js';

/* Тетрис: меню режимов. «Классика» - падающие фигуры на поле 10×20, «Пазл» - расстановка фигур на поле 10×10
   (tetrisPuzzle.js). Всё считается в браузере; хранится только рекорд каждого режима (localStorage). */

export const COLS = 10;
export const ROWS = 20;
const CELL = 36; // внутренний размер клетки canvas в пикселях (CSS масштабирует)
const CLASSIC_BEST_KEY = 'toolkit.tetris.best';
const LINE_POINTS = [0, 100, 300, 500, 800];
const CLEAR_FLASH_MS = 170;
const REPEAT_DELAY_MS = 170;
const REPEAT_RATE_MS = 55;

const PIECES = {
  I: { color: '#2EC4E6', m: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]] },
  O: { color: '#F5C518', m: [[1, 1], [1, 1]] },
  T: { color: '#A855F7', m: [[0, 1, 0], [1, 1, 1], [0, 0, 0]] },
  S: { color: '#34C759', m: [[0, 1, 1], [1, 1, 0], [0, 0, 0]] },
  Z: { color: '#FF5C5C', m: [[1, 1, 0], [0, 1, 1], [0, 0, 0]] },
  J: { color: '#2589F4', m: [[1, 0, 0], [1, 1, 1], [0, 0, 0]] },
  L: { color: '#FF9F1A', m: [[0, 0, 1], [1, 1, 1], [0, 0, 0]] },
};
const TYPES = Object.keys(PIECES);

/* ----- чистая логика (проверяется тестом, без DOM) ----- */

export const createBoard = () => Array.from({ length: ROWS }, () => Array(COLS).fill(null));
export const rotateCW = (m) => m[0].map((_, c) => m.map((row) => row[c]).reverse());

export function collides(board, m, px, py) {
  for (let r = 0; r < m.length; r += 1) {
    for (let c = 0; c < m[r].length; c += 1) {
      if (!m[r][c]) continue; // eslint-disable-line no-continue
      const x = px + c;
      const y = py + r;
      if (x < 0 || x >= COLS || y >= ROWS) return true;
      if (y >= 0 && board[y][x]) return true;
    }
  }
  return false;
}

export function lockPiece(board, m, px, py, color) {
  m.forEach((row, r) => row.forEach((cell, c) => {
    if (cell && py + r >= 0) board[py + r][px + c] = color;
  }));
}

export const fullRows = (board) => board.map((row, i) => (row.every(Boolean) ? i : -1)).filter((i) => i >= 0);

export function removeRows(board, rows) {
  const keep = board.filter((_, i) => !rows.includes(i));
  const fresh = Array.from({ length: rows.length }, () => Array(COLS).fill(null));
  board.splice(0, board.length, ...fresh, ...keep);
}

/** Поворот по часовой с небольшими «пинками» от стены и пола; null - повернуть нельзя. */
export function tryRotate(board, m, px, py) {
  const rotated = rotateCW(m);
  for (const dy of [0, -1]) {
    for (const dx of [0, -1, 1, -2, 2]) {
      if (!collides(board, rotated, px + dx, py + dy)) return { m: rotated, x: px + dx, y: py + dy };
    }
  }
  return null;
}

const svg = (path) => `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const CONTROL_ICONS = {
  left: svg('<path d="m15 18-6-6 6-6"/>'),
  right: svg('<path d="m9 18 6-6-6-6"/>'),
  down: svg('<path d="m6 9 6 6 6-6"/>'),
  rotate: svg('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>'),
  drop: svg('<path d="m7 6 5 5 5-5"/><path d="m7 13 5 5 5-5"/><path d="M5 21h14"/>'),
};

const readBest = (key) => { try { return Number(localStorage.getItem(key)) || 0; } catch (err) { return 0; } };
const writeBest = (key, value) => { try { localStorage.setItem(key, String(value)); } catch (err) { /* без сохранения */ } };

/* ----- классический режим ----- */

function startClassic(content, { onMenu }) {
  let board = createBoard();
  let bag = [];
  let cur = null;
  let nextType = null;
  let score = 0;
  let lines = 0;
  let level = 1;
  let best = readBest(CLASSIC_BEST_KEY);
  let over = false;
  let paused = false;
  let clearing = null; // { rows, until }
  let acc = 0;
  let last = 0;
  let raf = 0;
  let alive = true;
  const stoppers = [];

  content.innerHTML = `
    <div class="game-wrap">
      <div class="tt-top">
        <button class="btn alt small" id="tt-menu">← Режимы</button>
        <button class="btn alt small" id="tt-pause">Пауза</button>
      </div>
      <div class="tt-layout">
        <div class="tt-field">
          <canvas class="tt-canvas" id="tt-canvas" width="${COLS * CELL}" height="${ROWS * CELL}"></canvas>
          <div class="g2048-over" id="tt-over" hidden></div>
        </div>
        <div class="tt-side">
          <div class="tt-box"><small>Дальше</small><canvas id="tt-next" width="96" height="96"></canvas></div>
          <div class="tt-box"><small>Счёт</small><b id="tt-score">0</b></div>
          <div class="tt-box"><small>Рекорд</small><b id="tt-best">0</b></div>
          <div class="tt-box"><small>Линии</small><b id="tt-lines">0</b></div>
          <div class="tt-box"><small>Уровень</small><b id="tt-level">1</b></div>
        </div>
      </div>
      <div class="tt-controls">
        <button data-act="left" aria-label="Влево">${CONTROL_ICONS.left}</button>
        <button data-act="rotate" aria-label="Повернуть">${CONTROL_ICONS.rotate}</button>
        <button data-act="right" aria-label="Вправо">${CONTROL_ICONS.right}</button>
        <button data-act="down" aria-label="Вниз">${CONTROL_ICONS.down}</button>
        <button data-act="drop" aria-label="Сбросить вниз">${CONTROL_ICONS.drop}</button>
      </div>
      <p class="note game-hint">На поле: касание - поворот, ведите пальцем вбок - сдвиг, резкий свайп вниз - сброс. Кнопки работают с удержанием.</p>
    </div>`;

  const canvas = $('#tt-canvas', content);
  const ctx = canvas.getContext('2d');
  const nextCanvas = $('#tt-next', content);
  const nctx = nextCanvas.getContext('2d');
  const overlay = $('#tt-over', content);
  const pauseBtn = $('#tt-pause', content);

  const takeType = () => {
    if (!bag.length) {
      bag = [...TYPES];
      for (let i = bag.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
    }
    return bag.pop();
  };

  const interval = () => Math.max(70, 820 - (level - 1) * 72);

  function paintStats() {
    $('#tt-score', content).textContent = score;
    $('#tt-best', content).textContent = best;
    $('#tt-lines', content).textContent = lines;
    $('#tt-level', content).textContent = level;
  }

  function showOverlay(html) {
    overlay.innerHTML = html;
    overlay.hidden = false;
  }

  function endGame() {
    over = true;
    haptic('error');
    showOverlay(`<b>Конец игры</b><span>Счёт: ${score}</span><button class="btn" id="tt-again">Ещё раз</button>`);
    $('#tt-again', content).onclick = restart;
  }

  function spawn() {
    const type = nextType || takeType();
    nextType = takeType();
    const m = PIECES[type].m.map((row) => row.slice());
    cur = { type, m, x: Math.floor((COLS - m[0].length) / 2), y: type === 'I' ? -1 : 0 };
    if (collides(board, cur.m, cur.x, cur.y)) endGame();
    acc = 0;
  }

  function lock() {
    // Фигура зафиксировалась хотя бы частично выше поля - стопка достигла верха, это конец игры.
    const lockedOut = cur.m.some((row, r) => row.some(Boolean) && cur.y + r < 0);
    lockPiece(board, cur.m, cur.x, cur.y, PIECES[cur.type].color);
    if (lockedOut) {
      cur = null;
      endGame();
      return;
    }
    const rows = fullRows(board);
    if (rows.length) {
      clearing = { rows, until: performance.now() + CLEAR_FLASH_MS };
      haptic(rows.length > 1 ? 'success' : 'medium');
      cur = null;
    } else {
      haptic('light');
      spawn();
    }
  }

  function finishClear() {
    const { rows } = clearing;
    removeRows(board, rows);
    score += LINE_POINTS[rows.length] * level;
    lines += rows.length;
    level = 1 + Math.floor(lines / 10);
    if (score > best) { best = score; writeBest(CLASSIC_BEST_KEY, best); }
    if (rows.length === 4) confetti($('.game-wrap', content), { count: 28 });
    clearing = null;
    paintStats();
    spawn();
  }

  const busy = () => over || paused || clearing || !cur;

  function move(dx) {
    if (busy() || collides(board, cur.m, cur.x + dx, cur.y)) return;
    cur.x += dx;
  }

  function softDrop() {
    if (busy()) return;
    if (!collides(board, cur.m, cur.x, cur.y + 1)) {
      cur.y += 1;
      score += 1;
      acc = 0;
      if (score > best) { best = score; writeBest(CLASSIC_BEST_KEY, best); }
      paintStats();
    } else {
      lock();
    }
  }

  function hardDrop() {
    if (busy()) return;
    let dropped = 0;
    while (!collides(board, cur.m, cur.x, cur.y + 1)) { cur.y += 1; dropped += 1; }
    score += dropped * 2;
    if (score > best) { best = score; writeBest(CLASSIC_BEST_KEY, best); }
    paintStats();
    lock();
  }

  function rotate() {
    if (busy()) return;
    const result = tryRotate(board, cur.m, cur.x, cur.y);
    if (result) { cur.m = result.m; cur.x = result.x; cur.y = result.y; }
  }

  function restart() {
    board = createBoard();
    bag = [];
    nextType = null;
    score = 0;
    lines = 0;
    level = 1;
    over = false;
    paused = false;
    clearing = null;
    overlay.hidden = true;
    pauseBtn.textContent = 'Пауза';
    paintStats();
    spawn();
  }

  function setPaused(value) {
    if (over) return;
    paused = value;
    pauseBtn.textContent = paused ? 'Продолжить' : 'Пауза';
    if (paused) showOverlay('<b>Пауза</b><button class="btn" id="tt-resume">Продолжить</button>');
    else overlay.hidden = true;
    const resume = $('#tt-resume', content);
    if (resume) resume.onclick = () => setPaused(false);
  }

  /* ----- отрисовка ----- */
  function drawCell(g, x, y, size, color, alpha = 1) {
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.fillRect(x + 1, y + 1, size - 2, size - 2);
    g.fillStyle = 'rgba(255,255,255,.28)';
    g.fillRect(x + 1, y + 1, size - 2, 4);
    g.fillStyle = 'rgba(0,0,0,.18)';
    g.fillRect(x + 1, y + size - 5, size - 2, 4);
    g.globalAlpha = 1;
  }

  function draw(now) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = 'rgba(127,127,127,.14)';
    ctx.lineWidth = 1;
    for (let x = 1; x < COLS; x += 1) { ctx.beginPath(); ctx.moveTo(x * CELL, 0); ctx.lineTo(x * CELL, ROWS * CELL); ctx.stroke(); }
    for (let y = 1; y < ROWS; y += 1) { ctx.beginPath(); ctx.moveTo(0, y * CELL); ctx.lineTo(COLS * CELL, y * CELL); ctx.stroke(); }

    board.forEach((row, y) => row.forEach((color, x) => { if (color) drawCell(ctx, x * CELL, y * CELL, CELL, color); }));

    if (cur) {
      let gy = cur.y;
      while (!collides(board, cur.m, cur.x, gy + 1)) gy += 1;
      const color = PIECES[cur.type].color;
      cur.m.forEach((row, r) => row.forEach((cell, c) => {
        if (!cell) return;
        if (gy !== cur.y) drawCell(ctx, (cur.x + c) * CELL, (gy + r) * CELL, CELL, color, 0.22);
        if (cur.y + r >= 0) drawCell(ctx, (cur.x + c) * CELL, (cur.y + r) * CELL, CELL, color);
      }));
    }

    if (clearing) {
      const blink = Math.floor(now / 60) % 2 === 0;
      ctx.fillStyle = blink ? 'rgba(255,255,255,.85)' : 'rgba(255,255,255,.45)';
      clearing.rows.forEach((y) => ctx.fillRect(0, y * CELL, COLS * CELL, CELL));
    }

    nctx.clearRect(0, 0, 96, 96);
    if (nextType) {
      const { m, color } = PIECES[nextType];
      const size = 22;
      const offX = (96 - m[0].length * size) / 2;
      const rowsUsed = m.map((row, i) => (row.some(Boolean) ? i : -1)).filter((i) => i >= 0);
      const top = Math.min(...rowsUsed);
      const offY = (96 - rowsUsed.length * size) / 2 - top * size;
      m.forEach((row, r) => row.forEach((cell, c) => { if (cell) drawCell(nctx, offX + c * size, offY + r * size, size, color); }));
    }
  }

  function frame(now) {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    if (!content.isConnected) { stop(); return; } // eslint-disable-line no-use-before-define
    const dt = Math.min(100, now - (last || now));
    last = now;

    if (clearing && now >= clearing.until) finishClear();
    if (!busy()) {
      acc += dt;
      while (acc >= interval() && !busy()) {
        acc -= interval();
        if (!collides(board, cur.m, cur.x, cur.y + 1)) cur.y += 1; else lock();
      }
    }
    draw(now);
  }

  /* ----- ввод ----- */
  const ACTIONS = { left: () => move(-1), right: () => move(1), down: softDrop, rotate, drop: hardDrop };
  const REPEATING = new Set(['left', 'right', 'down']);

  content.querySelectorAll('.tt-controls button').forEach((btn) => {
    const action = ACTIONS[btn.dataset.act];
    let delay = null;
    let rate = null;
    const halt = () => { clearTimeout(delay); clearInterval(rate); delay = null; rate = null; };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      halt();
      action();
      if (REPEATING.has(btn.dataset.act)) delay = setTimeout(() => { rate = setInterval(action, REPEAT_RATE_MS); }, REPEAT_DELAY_MS);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, halt));
    stoppers.push(halt);
  });

  let gesture = null;
  canvas.addEventListener('pointerdown', (e) => {
    gesture = { x: e.clientX, y: e.clientY, lastX: e.clientX, t: performance.now(), acc: 0, moved: false };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!gesture) return;
    const step = (canvas.getBoundingClientRect().width / COLS) * 0.9;
    gesture.acc += e.clientX - gesture.lastX;
    gesture.lastX = e.clientX;
    while (Math.abs(gesture.acc) >= step) {
      const sign = Math.sign(gesture.acc);
      move(sign);
      gesture.acc -= sign * step;
      gesture.moved = true;
    }
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!gesture) return;
    const cell = canvas.getBoundingClientRect().width / COLS;
    const dx = e.clientX - gesture.x;
    const dy = e.clientY - gesture.y;
    const dt = performance.now() - gesture.t;
    if (!gesture.moved && Math.abs(dx) < 10 && Math.abs(dy) < 10 && dt < 300) rotate();
    else if (dy > cell * 3 && Math.abs(dy) > Math.abs(dx) * 1.5 && dt < 350) hardDrop();
    gesture = null;
  });
  canvas.addEventListener('pointercancel', () => { gesture = null; });

  const onKey = (e) => {
    if (!content.isConnected || e.metaKey || e.ctrlKey || e.altKey) return;
    const map = { ArrowLeft: () => move(-1), ArrowRight: () => move(1), ArrowDown: softDrop, ArrowUp: rotate, x: rotate, z: rotate, ' ': hardDrop, p: () => setPaused(!paused) };
    const action = map[e.key];
    if (!action) return;
    e.preventDefault();
    action();
  };
  document.addEventListener('keydown', onKey);

  const onHidden = () => { if (document.hidden && !paused && !over) setPaused(true); };
  document.addEventListener('visibilitychange', onHidden);

  pauseBtn.onclick = () => setPaused(!paused);
  $('#tt-menu', content).onclick = () => onMenu();

  function stop() {
    alive = false;
    cancelAnimationFrame(raf);
    stoppers.forEach((halt) => halt());
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onHidden);
  }

  paintStats();
  spawn();
  raf = requestAnimationFrame(frame);

  return { stop };
}

/* ----- меню режимов ----- */

export function renderTetris(content, screen) {
  screen._stopTetris?.(); // повторная отрисовка экрана не должна оставлять работающий цикл прошлой игры
  let current = null;

  const stopCurrent = () => { current?.stop(); current = null; };

  function showMenu() {
    stopCurrent();
    content.innerHTML = `
      <div class="game-wrap">
        <p class="note game-hint">Выберите режим. Рекорды хранятся отдельно для каждого.</p>
        <button class="li tt-mode" data-mode="classic">
          <span class="gico">🧱</span>
          <span class="gr"><b>Классика</b><small>Падающие фигуры, 10×20 · рекорд ${readBest(CLASSIC_BEST_KEY)}</small></span>
        </button>
        <button class="li tt-mode" data-mode="puzzle">
          <span class="gico">🧩</span>
          <span class="gr"><b>Пазл</b><small>Расставляйте фигуры на поле 10×10 · рекорд ${readBest(PUZZLE_BEST_KEY)}</small></span>
        </button>
      </div>`;
    content.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.onclick = () => {
        haptic('light');
        current = (btn.dataset.mode === 'classic' ? startClassic : startPuzzle)(content, { onMenu: showMenu });
      };
    });
  }

  screen._stopTetris = stopCurrent;
  screen.onClose = stopCurrent;
  showMenu();
}
