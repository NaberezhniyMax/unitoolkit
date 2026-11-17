import { $, $$ } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';
import { floatText, playClass, reducedMotion } from './fx.js';
import { registerPvpGame, renderPvpMenu, startSolo } from './pvp.js';

/* Морской бой 10x10 (русские правила): 4+3+3+2+2+2+1+1+1+1 клеток, корабли не касаются даже углами,
   попавший стреляет снова. Все правила и бот - на сервере (web/pvp/battleship.js); здесь только
   расстановка флота, отрисовка досок и анимации выстрелов. */

const SIZE = 10;
const FLEET = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1];
const COLS = 'АБВГДЕЖЗИК';
const coord = (x, y) => `${COLS[x]}${y + 1}`;
const inside = (x, y) => x >= 0 && y >= 0 && x < SIZE && y < SIZE;
const cellsOf = (s) => Array.from({ length: s.len }, (_, i) => [s.x + (s.dir === 'h' ? i : 0), s.y + (s.dir === 'v' ? i : 0)]);
const sig = (v) => JSON.stringify(v);

/* ----------------------------------------------------- расстановка (клиент) */

/** Можно ли поставить корабль к уже стоящим: в пределах поля и без касаний. */
function canPlace(ships, ship) {
  const occupied = new Set(ships.flatMap((s) => cellsOf(s).map(([x, y]) => `${x},${y}`)));
  return cellsOf(ship).every(([x, y]) => {
    if (!inside(x, y)) return false;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (occupied.has(`${x + dx},${y + dy}`)) return false;
    return true;
  });
}

function randomFleet() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const ships = [];
    let ok = true;
    for (const len of FLEET) {
      let placed = false;
      for (let tries = 0; tries < 200 && !placed; tries += 1) {
        const dir = Math.random() < 0.5 ? 'h' : 'v';
        const ship = { len, dir, x: Math.floor(Math.random() * (dir === 'h' ? SIZE - len + 1 : SIZE)), y: Math.floor(Math.random() * (dir === 'v' ? SIZE - len + 1 : SIZE)) };
        if (canPlace(ships, ship)) { ships.push(ship); placed = true; }
      }
      if (!placed) { ok = false; break; }
    }
    if (ok) return ships;
  }
  return [];
}

/* ------------------------------------------------------------------ доска */

/** Доска с подписями. Клетки и слой кораблей создаются один раз, дальше только перекрашиваются (анимации не прерываются). */
function createBoard(host, { onCell, onHover, extraClass = '' } = {}) {
  const cols = [...COLS].map((c) => `<span>${c}</span>`).join('');
  const rows = Array.from({ length: SIZE }, (_, i) => `<span>${i + 1}</span>`).join('');
  const cells = Array.from({ length: SIZE * SIZE }, (_, i) => `<button type="button" class="bc" data-x="${i % SIZE}" data-y="${Math.floor(i / SIZE)}" tabindex="-1" aria-label="${coord(i % SIZE, Math.floor(i / SIZE))}"></button>`).join('');
  host.innerHTML = `
    <div class="bs-wrap ${extraClass}">
      <div class="bs-cols">${cols}</div>
      <div class="bs-rows">${rows}</div>
      <div class="bs-board"><div class="bs-ships"></div><div class="bs-cells">${cells}</div></div>
    </div>`;
  const root = $('.bs-board', host);
  const layer = $('.bs-ships', host);
  const nodes = $$('.bc', host);
  const at = (x, y) => nodes[y * SIZE + x];
  let prev = null; // прошлое состояние выстрелов: по нему находим клетки, где что-то изменилось
  let shipSig = '';
  let target = null;
  let enabled = false;

  root.addEventListener('click', (e) => {
    const b = e.target.closest('.bc');
    if (b && onCell) onCell(Number(b.dataset.x), Number(b.dataset.y));
  });
  if (onHover) {
    root.addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse') { const b = e.target.closest('.bc'); if (b) onHover(Number(b.dataset.x), Number(b.dataset.y)); } });
    root.addEventListener('pointerleave', () => onHover(-1, -1));
  }

  return {
    root,
    at,
    setEnabled(v) { enabled = v; root.classList.toggle('live', v); },
    isEnabled: () => enabled,

    /** Рисует корабли. list: [{len,x,y,dir,sunk?}]; kind: 'own' | 'enemy' | 'ghost'. */
    setShips(list, kind = 'own', flashNew = false) {
      const next = sig(list.map((s) => [s.len, s.x, s.y, s.dir, Boolean(s.sunk), Boolean(s.missed)]));
      if (next === shipSig) return;
      const known = new Set(shipSig ? JSON.parse(shipSig).filter((s) => s[4]).map((s) => `${s[1]},${s[2]}`) : []);
      shipSig = next;
      layer.innerHTML = list.map((s) => {
        const fresh = flashNew && s.sunk && !known.has(`${s.x},${s.y}`);
        return `<i class="bs-ship ${kind} ${s.sunk ? 'sunk' : ''} ${s.missed ? 'missed' : ''} ${fresh ? 'reveal' : ''}" style="left:${s.x * 10}%;top:${s.y * 10}%;width:${(s.dir === 'h' ? s.len : 1) * 10}%;height:${(s.dir === 'v' ? s.len : 1) * 10}%"></i>`;
      }).join('');
    },

    /** shots[y][x]: 0 - нет, 1 - мимо, 2 - попадание. fxCell - клетка последнего выстрела (получает яркую анимацию). */
    paint(shots, { fxCell = null } = {}) {
      const first = prev === null;
      let autoDelay = 0;
      for (let y = 0; y < SIZE; y += 1) {
        for (let x = 0; x < SIZE; x += 1) {
          const v = shots[y][x];
          const el = at(x, y);
          const before = first ? v : prev[y][x];
          el.classList.toggle('miss', v === 1);
          el.classList.toggle('hit', v === 2);
          el.disabled = !(enabled && v === 0);
          if (v !== before) {
            const isMain = fxCell && fxCell.x === x && fxCell.y === y;
            const cls = v === 2 ? 'fx-hit' : 'fx-miss';
            if (!reducedMotion()) {
              el.style.setProperty('--d', `${isMain ? 0 : 140 + autoDelay * 28}ms`);
              if (!isMain) autoDelay += 1;
              playClass(el, cls);
              if (isMain) el.classList.add('fx-main');
            }
          }
        }
      }
      prev = shots.map((r) => r.slice());
    },

    setTarget(x, y) {
      if (target) at(target[0], target[1]).classList.remove('target');
      target = x === null ? null : [x, y];
      if (target) at(x, y).classList.add('target');
    },

    ghost(cellsList, ok) {
      nodes.forEach((n) => n.classList.remove('gh-ok', 'gh-bad'));
      (cellsList || []).forEach(([x, y]) => { if (inside(x, y)) at(x, y).classList.add(ok ? 'gh-ok' : 'gh-bad'); });
    },

    shake() { playClass(root, 'shake'); },
    bump() { playClass(root, 'bump'); },
  };
}

/* ------------------------------------------------------------- расстановка */

function mountPlacement(host, { send, getReady }) {
  const draft = { ships: [], len: 4, dir: 'h' };

  host.innerHTML = `
    <div class="bs-place">
      <p class="note game-hint" id="bsp-hint"></p>
      <div id="bsp-board"></div>
      <div class="bs-tray" id="bsp-tray"></div>
      <div class="row">
        <button class="btn alt" id="bsp-rot">↻ Повернуть</button>
        <button class="btn alt" id="bsp-rand">🎲 Случайно</button>
      </div>
      <div class="row">
        <button class="btn ghost" id="bsp-clear">Очистить</button>
        <button class="btn spin-btn" id="bsp-ready" disabled>Готов к бою</button>
      </div>
    </div>`;

  const remaining = (len) => FLEET.filter((l) => l === len).length - draft.ships.filter((s) => s.len === len).length;
  const nextLen = () => [4, 3, 2, 1].find((l) => remaining(l) > 0) || 0;

  const board = createBoard($('#bsp-board', host), {
    onCell(x, y) {
      // клик по своему кораблю - поднять его и поставить заново
      const idx = draft.ships.findIndex((s) => cellsOf(s).some(([cx, cy]) => cx === x && cy === y));
      if (idx >= 0) {
        const [ship] = draft.ships.splice(idx, 1);
        draft.len = ship.len;
        draft.dir = ship.dir;
        haptic('light');
        draw();
        return;
      }
      if (!draft.len) { toast('Все корабли уже на поле - нажмите «Готов к бою»'); return; }
      // если корабль не помещается от этой клетки, сдвигаем его внутрь поля
      const ship = { len: draft.len, dir: draft.dir, x: Math.min(x, draft.dir === 'h' ? SIZE - draft.len : SIZE - 1), y: Math.min(y, draft.dir === 'v' ? SIZE - draft.len : SIZE - 1) };
      if (!canPlace(draft.ships, ship)) { board.shake(); haptic('warning'); toast('Корабли не должны касаться друг друга'); return; }
      draft.ships.push(ship);
      draft.len = nextLen();
      haptic('light');
      draw(ship);
    },
    onHover(x, y) {
      if (x < 0 || !draft.len) { board.ghost([], true); return; }
      const ship = { len: draft.len, dir: draft.dir, x: Math.min(x, draft.dir === 'h' ? SIZE - draft.len : SIZE - 1), y: Math.min(y, draft.dir === 'v' ? SIZE - draft.len : SIZE - 1) };
      board.ghost(cellsOf(ship), canPlace(draft.ships, ship));
    },
  });
  board.setEnabled(true);
  board.paint(Array.from({ length: SIZE }, () => Array(SIZE).fill(0)));

  const drawTray = () => {
    $('#bsp-tray', host).innerHTML = [4, 3, 2, 1].map((len) => {
      const left = remaining(len);
      return `<button class="bs-chip ${draft.len === len ? 'on' : ''} ${left ? '' : 'done'}" data-len="${len}" ${left ? '' : 'disabled'} aria-label="${len}-палубный, осталось ${left}">
        <span class="bs-mini">${Array.from({ length: len }, () => '<i></i>').join('')}</span><b>×${left}</b></button>`;
    }).join('');
    $$('[data-len]', host).forEach((b) => { b.onclick = () => { draft.len = Number(b.dataset.len); drawTray(); }; });
  };

  function draw(justPlaced = null) {
    board.setShips(draft.ships, 'own');
    board.ghost([], true);
    drawTray();
    const done = draft.ships.length === FLEET.length;
    $('#bsp-ready', host).disabled = !done;
    $('#bsp-rot', host).textContent = draft.dir === 'h' ? '↻ Горизонтально' : '↻ Вертикально';
    $('#bsp-hint', host).textContent = done ? 'Флот готов. Можно переставить корабли: коснитесь корабля, чтобы поднять его.' : `Выберите корабль и коснитесь клетки. Осталось расставить: ${FLEET.length - draft.ships.length}`;
    if (justPlaced) {
      const el = $$('.bs-ship', host).pop();
      if (el) playClass(el, 'drop');
    }
  }

  $('#bsp-rot', host).onclick = () => { draft.dir = draft.dir === 'h' ? 'v' : 'h'; haptic('light'); draw(); };
  $('#bsp-clear', host).onclick = () => { draft.ships = []; draft.len = 4; draw(); };
  $('#bsp-rand', host).onclick = () => { draft.ships = randomFleet(); draft.len = 0; haptic('light'); draw(); };
  $('#bsp-ready', host).onclick = async (e) => {
    e.currentTarget.disabled = true;
    const res = await send({ type: 'place', ships: draft.ships });
    if (!res && host.isConnected && !getReady()) $('#bsp-ready', host).disabled = false;
  };
  draw();
}

/* ---------------------------------------------------------------------- бой */

function legendHtml(left) {
  return [4, 3, 2, 1].map((len) => {
    const total = FLEET.filter((l) => l === len).length;
    const alive = left?.[len] ?? total;
    return `<span class="bs-lg">${Array.from({ length: total }, (_, k) => `<span class="bs-mini ${k >= alive ? 'dead' : ''}">${Array.from({ length: len }, () => '<i></i>').join('')}</span>`).join('')}</span>`;
  }).join('');
}

const LAST_TEXT = {
  miss: (who, c) => `${who}: ${c} - мимо`,
  hit: (who, c) => `${who}: ${c} - ранил!`,
  sunk: (who, c, len) => `${who}: ${c} - ${len > 1 ? `${len}-палубный потоплен` : 'однопалубный потоплен'}!`,
};

function mountBattle(host, { send }) {
  host.innerHTML = `
    <div class="bs-battle">
      <div class="bs-status" id="bs-status"></div>
      <div class="bs-last" id="bs-last"></div>
      <div class="bs-title"><span>Флот соперника</span><small id="bs-eleft"></small></div>
      <div id="bs-enemy"></div>
      <button class="btn spin-btn" id="bs-fire" disabled>🎯 Огонь!</button>
      <div class="bs-legend" id="bs-legend" aria-label="Корабли соперника"></div>
      <div class="bs-title"><span>Ваш флот</span><small id="bs-mleft"></small></div>
      <div id="bs-mine" class="bs-mine"></div>
    </div>`;

  let selected = null;
  let lastSeq = null;
  let current = null;

  const fire = async () => {
    if (!selected || !current?.myTurn) return;
    const { x, y } = selected;
    selected = null;
    enemy.setTarget(null);
    enemy.setEnabled(false);
    $('#bs-fire', host).disabled = true;
    haptic('medium');
    const res = await send({ type: 'fire', x, y });
    if (!res && host.isConnected && current?.myTurn) { enemy.setEnabled(true); enemy.paint(current.enemy.shots); }
  };

  const enemy = createBoard($('#bs-enemy', host), {
    onCell(x, y) {
      if (!current?.myTurn || current.enemy.shots[y][x] !== 0) return;
      if (selected && selected.x === x && selected.y === y) { fire(); return; } // повторное касание - огонь
      selected = { x, y };
      enemy.setTarget(x, y);
      $('#bs-fire', host).disabled = false;
      $('#bs-fire', host).textContent = `🎯 Огонь! ${coord(x, y)}`;
      haptic('light');
    },
  });
  const mine = createBoard($('#bs-mine', host), { extraClass: 'small' });
  $('#bs-fire', host).onclick = fire;

  return {
    update(g, room) {
      current = g;
      const me = room.mySeat;
      const fresh = g.last && g.last.seq !== lastSeq;
      const firstPaint = lastSeq === null;
      const L = g.last;

      // выстрел только что произошёл - подсветим его на нужной доске
      const onEnemy = L && L.seat === me;
      const animate = fresh && !firstPaint;

      enemy.setEnabled(g.myTurn);
      enemy.paint(g.enemy.shots, { fxCell: animate && onEnemy ? L : null });
      enemy.setShips([...g.enemy.sunk, ...(g.enemy.ships || []).filter((s) => !s.sunk).map((s) => ({ ...s, missed: true }))], 'enemy', animate);
      mine.paint(g.mine.shots, { fxCell: animate && L && L.seat !== me ? L : null });
      mine.setShips(g.mine.ships, 'own', animate);

      if (animate) {
        const board = onEnemy ? enemy : mine;
        if (L.res === 'miss') haptic('light');
        else { board.shake(); haptic(L.res === 'sunk' ? 'success' : 'medium'); }
        if (L.res !== 'miss') {
          const anchor = onEnemy ? $('#bs-enemy', host) : $('#bs-mine', host);
          floatText(anchor, L.res === 'sunk' ? (onEnemy ? 'Потоплен!' : 'Потеряли корабль') : (onEnemy ? 'Попал!' : 'Ранили'), onEnemy ? 'good' : 'bad');
        }
      }
      lastSeq = g.last ? g.last.seq : 0;

      // цель сбрасываем, если ход ушёл или клетка уже занята
      if (!g.myTurn || (selected && g.enemy.shots[selected.y][selected.x] !== 0)) { selected = null; enemy.setTarget(null); }
      $('#bs-fire', host).disabled = !selected;
      $('#bs-fire', host).textContent = selected ? `🎯 Огонь! ${coord(selected.x, selected.y)}` : '🎯 Огонь!';
      $('#bs-fire', host).hidden = g.finished;

      const status = $('#bs-status', host);
      status.className = `bs-status ${g.finished ? 'done' : g.myTurn ? 'mine' : 'theirs'}`;
      status.innerHTML = g.finished ? '' : g.myTurn
        ? (L && L.seat === me && L.res !== 'miss' ? 'Попадание! Стреляйте ещё' : 'Ваш ход: выберите клетку')
        : '<span>Соперник целится</span><i class="dots"><b>.</b><b>.</b><b>.</b></i>';
      status.hidden = g.finished;

      const lastEl = $('#bs-last', host);
      if (L) {
        const who = L.seat === me ? 'Вы' : 'Соперник';
        lastEl.textContent = LAST_TEXT[L.res](who, coord(L.x, L.y), L.ship?.len);
        lastEl.className = `bs-last ${L.res} ${L.seat === me ? 'you' : 'foe'}`;
      } else lastEl.textContent = '';

      const eLeft = FLEET.length - g.enemy.sunk.length;
      const mLeft = g.mine.ships.filter((s) => !s.sunk).length;
      $('#bs-eleft', host).textContent = `осталось ${eLeft}`;
      $('#bs-mleft', host).textContent = `осталось ${mLeft}`;
      $('#bs-legend', host).innerHTML = legendHtml(g.enemy.left);
    },
  };
}

/* ------------------------------------------------------ игра по сети (экран) */

registerPvpGame('bs', {
  mount({ host, send, game }) {
    let mode = null;
    let inst = null;
    let lastPhase = null;

    const setMode = (next) => {
      if (mode === next) return;
      mode = next;
      if (next === 'place') inst = { update() {}, ...mountPlacementShell() };
      else if (next === 'wait') inst = mountWait();
      else inst = mountBattle(host, { send });
    };

    function mountPlacementShell() {
      mountPlacement(host, { send, getReady: () => Boolean(game()?.mine) });
      return {};
    }

    function mountWait() {
      host.innerHTML = `
        <div class="bs-wait">
          <p class="note game-hint" id="bs-wait-note">Флот расставлен. Ждём соперника…</p>
          <div id="bs-wait-board"></div>
        </div>`;
      const board = createBoard($('#bs-wait-board', host), { extraClass: 'small' });
      board.paint(Array.from({ length: SIZE }, () => Array(SIZE).fill(0)));
      return { update(g) { board.setShips(g.mine?.ships || [], 'own'); } };
    }

    return {
      update(g, room) {
        const me = room.mySeat;
        let next;
        if (g.phase === 'placing') next = g.ready[me] ? 'wait' : 'place';
        else next = 'battle';
        // новая партия (реванш): расстановка начинается заново
        if (g.phase === 'placing' && lastPhase && lastPhase !== 'placing') mode = null;
        lastPhase = g.phase;
        setMode(next);
        inst.update(g, room);
      },
    };
  },

  endText(g, room) {
    const me = room.mySeat;
    if (g.winner === me) {
      return { text: g.reason === 'left' ? 'Соперник вышел - победа за вами!' : g.reason === 'timeout' ? 'Соперник не отвечает - победа за вами!' : 'Победа! Весь флот соперника потоплен 🎉', kind: 'win' };
    }
    return { text: g.reason === 'timeout' ? 'Время вышло - победа соперника.' : 'Поражение. Ваш флот потоплен.', kind: 'lose' };
  },
});

/* ------------------------------------------------------------- экран игры */

export function renderBattleship(content) {
  let mode = 'bot';
  let skill = 'hard';
  let stop = null;

  content.innerHTML = `
    <div class="game-wrap">
      <div class="seg" role="tablist" aria-label="Режим игры">
        <button role="tab" data-mode="bot" aria-selected="true">🤖 С ботом</button>
        <button role="tab" data-mode="friend" aria-selected="false">👥 С другом</button>
      </div>
      <div id="bs-mode"></div>
    </div>`;

  const show = () => {
    stop?.();
    stop = null;
    $$('[data-mode]', content).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === mode)));
    const pane = document.createElement('div');
    $('#bs-mode', content).replaceChildren(pane);
    if (mode === 'friend') { stop = renderPvpMenu(pane, 'bs'); return; }

    pane.innerHTML = `
      <div class="pvp-menu">
        <div class="bs-hero" aria-hidden="true">⚓</div>
        <p class="note game-hint">Расставьте флот, затем топите корабли соперника. Попали - стреляете снова. Корабли не касаются друг друга, даже углами.</p>
        <div class="param-group"><span class="plabel">Сложность бота</span>
          <div class="opts" role="group">
            <button class="ch" data-skill="easy" aria-pressed="${skill === 'easy'}">Новичок</button>
            <button class="ch" data-skill="hard" aria-pressed="${skill === 'hard'}">Адмирал</button>
          </div>
        </div>
        <button class="btn spin-btn" id="bs-go">⚓ В бой</button>
      </div>`;
    $$('[data-skill]', pane).forEach((b) => {
      b.onclick = () => { skill = b.dataset.skill; $$('[data-skill]', pane).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
    });
    $('#bs-go', pane).onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try { await startSolo('bs', skill); } catch (err) { toast(err.message || 'Не удалось начать игру'); }
      if (btn.isConnected) btn.disabled = false;
    };
  };

  $$('[data-mode]', content).forEach((b) => { b.onclick = () => { if (mode !== b.dataset.mode) { mode = b.dataset.mode; show(); } }; });
  show();
}

