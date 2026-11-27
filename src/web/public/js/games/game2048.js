import { $ } from '../util.js';
import { haptic } from '../tg.js';
import { confetti } from './fx.js';

/* 2048. Всё считается в браузере. Плитки - DOM-элементы с transform, поэтому скольжение и «слияние» анимируются
   средствами CSS. Рекорд и текущая партия хранятся в localStorage: можно выйти из игры и вернуться. */

const SIZE = 4;
const TARGET = 2048;
const BEST_KEY = 'toolkit.2048.best';
const SAVE_KEY = 'toolkit.2048.save';
const SLIDE_MS = 130;
const SWIPE_MIN = 24;

const VECTORS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const KEY_DIR = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', a: 'left', d: 'right', w: 'up', s: 'down' };

const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch (err) { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* приватный режим: просто без сохранения */ } };
const drop = (key) => { try { localStorage.removeItem(key); } catch (err) { /* ничего */ } };

/**
 * Один ход по чистым данным (без DOM) - отдельная функция, чтобы логику можно было проверить тестом.
 * tiles: [{ id, v, x, y }]. Возвращает { moved, gained, removed: [плитки, влившиеся в соседние] }; tiles меняется на месте.
 */
export function slide(tiles, dir) {
  const [dx, dy] = VECTORS[dir];
  const at = (x, y) => tiles.find((t) => t.x === x && t.y === y && !t.gone);
  const inside = (x, y) => x >= 0 && y >= 0 && x < SIZE && y < SIZE;
  const xs = [...Array(SIZE).keys()];
  const ys = [...Array(SIZE).keys()];
  if (dx === 1) xs.reverse();
  if (dy === 1) ys.reverse();

  const mergedInto = new Set();
  const removed = [];
  let moved = false;
  let gained = 0;

  ys.forEach((y) => xs.forEach((x) => {
    const tile = at(x, y);
    if (!tile) return;
    let nx = x;
    let ny = y;
    while (inside(nx + dx, ny + dy) && !at(nx + dx, ny + dy)) { nx += dx; ny += dy; }
    const next = inside(nx + dx, ny + dy) ? at(nx + dx, ny + dy) : null;

    if (next && next.v === tile.v && !mergedInto.has(next.id)) {
      tile.x = next.x;
      tile.y = next.y;
      tile.gone = true; // доезжает до соседа и исчезает
      next.v *= 2;
      next.merged = true;
      mergedInto.add(next.id);
      gained += next.v;
      removed.push(tile);
      moved = true;
    } else if (nx !== x || ny !== y) {
      tile.x = nx;
      tile.y = ny;
      moved = true;
    }
  }));

  tiles.splice(0, tiles.length, ...tiles.filter((t) => !t.gone));
  return { moved, gained, removed };
}

/** Есть ли ещё ход: пустая клетка или два одинаковых соседа. */
export function canMove(tiles) {
  if (tiles.length < SIZE * SIZE) return true;
  const grid = new Map(tiles.map((t) => [`${t.x},${t.y}`, t.v]));
  return tiles.some((t) => grid.get(`${t.x + 1},${t.y}`) === t.v || grid.get(`${t.x},${t.y + 1}`) === t.v);
}

export function renderGame2048(content, screen) {
  screen._stop2048?.(); // повторная отрисовка экрана не должна оставлять старый обработчик клавиш

  let nextId = 1;
  let tiles = [];
  let score = 0;
  let best = Number(read(BEST_KEY)) || 0;
  let won = false;
  let over = false;
  let undoSnapshot = null;
  const elements = new Map(); // id -> элемент плитки

  content.innerHTML = `
    <div class="game-wrap">
      <div class="g2048-head">
        <div class="g2048-score"><small>Счёт</small><b id="g48-score">0</b></div>
        <div class="g2048-score"><small>Рекорд</small><b id="g48-best">0</b></div>
      </div>
      <p class="note game-hint">Свайпайте по полю (на компьютере - стрелки): одинаковые плитки сливаются. Соберите ${TARGET}!</p>
      <div class="g2048" id="g48-board">
        <div class="g2048-grid">${'<i class="g2048-cell"></i>'.repeat(SIZE * SIZE)}</div>
        <div class="g2048-tiles" id="g48-tiles"></div>
        <div class="g2048-over" id="g48-over" hidden></div>
      </div>
      <div class="row">
        <button class="btn alt" id="g48-undo" disabled>↩ Отменить ход</button>
        <button class="btn alt" id="g48-new">Новая игра</button>
      </div>
    </div>`;

  const board = $('#g48-board', content);
  const layer = $('#g48-tiles', content);
  const overlay = $('#g48-over', content);
  const undoBtn = $('#g48-undo', content);

  const classFor = (v) => `t2048 v${v <= TARGET * 2 ? v : 'big'} d${String(v).length}`;

  function spawn() {
    const free = [];
    for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) if (!tiles.some((t) => t.x === x && t.y === y)) free.push([x, y]);
    if (!free.length) return;
    const [x, y] = free[Math.floor(Math.random() * free.length)];
    tiles.push({ id: nextId++, v: Math.random() < 0.9 ? 2 : 4, x, y, fresh: true });
  }

  function paintTile(tile, el) {
    el.className = classFor(tile.v);
    el.style.setProperty('--x', tile.x);
    el.style.setProperty('--y', tile.y);
    const label = el.firstElementChild;
    label.textContent = tile.v;
    label.className = tile.fresh ? 'spawn' : (tile.merged ? 'merge' : '');
  }

  function sync(removed = []) {
    tiles.forEach((tile) => {
      let el = elements.get(tile.id);
      if (!el) {
        el = document.createElement('div');
        el.innerHTML = '<b></b>';
        layer.appendChild(el);
        elements.set(tile.id, el);
      }
      paintTile(tile, el);
      tile.fresh = false;
      tile.merged = false;
    });
    // Влившиеся плитки доезжают до соседа и пропадают после анимации.
    removed.forEach((tile) => {
      const el = elements.get(tile.id);
      if (!el) return;
      el.style.setProperty('--x', tile.x);
      el.style.setProperty('--y', tile.y);
      elements.delete(tile.id);
      setTimeout(() => el.remove(), SLIDE_MS);
    });
    $('#g48-score', content).textContent = score;
    $('#g48-best', content).textContent = best;
    undoBtn.disabled = !undoSnapshot || over;
  }

  const snapshot = () => ({ tiles: tiles.map(({ id, v, x, y }) => ({ id, v, x, y })), score, won });

  function save() {
    if (over) drop(SAVE_KEY);
    else write(SAVE_KEY, { tiles: tiles.map(({ v, x, y }) => ({ v, x, y })), score, won });
  }

  function showOverlay(html) {
    overlay.innerHTML = html;
    overlay.hidden = false;
  }

  function finish() {
    over = true;
    drop(SAVE_KEY);
    haptic('error');
    showOverlay(`<b>Ходов больше нет</b><span>Счёт: ${score}</span><button class="btn" data-act="new">Ещё раз</button>`);
  }

  function move(dir) {
    if (over || !overlay.hidden) return;
    const before = snapshot();
    const { moved, gained, removed } = slide(tiles, dir);
    if (!moved) return;

    undoSnapshot = before;
    score += gained;
    if (score > best) { best = score; write(BEST_KEY, best); }
    spawn();
    sync(removed);
    if (gained) haptic('light');

    if (!won && tiles.some((t) => t.v >= TARGET)) {
      won = true;
      confetti($('.game-wrap', content));
      haptic('success');
      showOverlay(`<b>${TARGET}! 🎉</b><span>Можно продолжать - рекорд не ограничен</span><button class="btn" data-act="go">Продолжить</button><button class="btn alt" data-act="new">Новая игра</button>`);
    } else if (!canMove(tiles)) {
      finish();
    }
    save();
  }

  function restore(saved) {
    tiles = saved.tiles.map((t) => ({ id: nextId++, v: t.v, x: t.x, y: t.y }));
    score = saved.score || 0;
    won = Boolean(saved.won);
  }

  function resetElements() {
    elements.clear();
    layer.innerHTML = '';
  }

  function newGame() {
    resetElements();
    tiles = [];
    score = 0;
    won = false;
    over = false;
    undoSnapshot = null;
    overlay.hidden = true;
    spawn();
    spawn();
    sync();
    save();
  }

  function undo() {
    if (!undoSnapshot || over) return;
    resetElements();
    tiles = undoSnapshot.tiles.map((t) => ({ ...t }));
    score = undoSnapshot.score;
    won = undoSnapshot.won;
    undoSnapshot = null;
    overlay.hidden = true;
    sync();
    save();
  }

  /* ----- ввод: свайп по полю и клавиатура ----- */
  let start = null;
  board.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY }; });
  board.addEventListener('pointerup', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    start = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_MIN) return;
    move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
  });
  board.addEventListener('pointercancel', () => { start = null; });

  const onKey = (e) => {
    if (!content.isConnected) return;
    const dir = KEY_DIR[e.key];
    if (!dir || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    move(dir);
  };
  document.addEventListener('keydown', onKey);
  screen._stop2048 = () => document.removeEventListener('keydown', onKey);
  screen.onClose = screen._stop2048;

  overlay.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'new') newGame();
    if (act === 'go') overlay.hidden = true;
  });
  $('#g48-new', content).onclick = newGame;
  undoBtn.onclick = undo;

  const saved = read(SAVE_KEY);
  if (saved?.tiles?.length && saved.tiles.every((t) => Number.isInteger(t.x) && Number.isInteger(t.y) && t.v > 0)) {
    restore(saved);
    sync();
    if (!canMove(tiles)) finish();
  } else {
    newGame();
  }
}
