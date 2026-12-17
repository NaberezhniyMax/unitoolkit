import { $, $$, esc } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';
import { registerPvpGame, renderPvpMenu, startSolo } from './pvp.js';

/* Шашки (русские): с ботом трёх уровней или с другом по ссылке. Партия идёт на сервере (комнаты pvp):
   он проверяет каждый ход, считает обязательное взятие и ходы бота. Экран только показывает доску и собирает
   ход: фигура -> клетка приземления (для серии взятий - по клеткам цепочки). Белые внизу у того, кто играет белыми. */

const SKILLS = [['easy', 'Лёгкий'], ['medium', 'Средний'], ['hard', 'Сложный']];
const name = (i) => `${String.fromCharCode(97 + (i & 7))}${8 - (i >> 3)}`;

/* ------------------------------------------------------------ меню */

export function renderCheckers(content) {
  let mode = 'bot';
  let skill = 'medium';
  let stop = null;

  content.innerHTML = `
    <div class="game-wrap">
      <div class="seg" role="tablist" aria-label="Режим игры">
        <button role="tab" data-mode="bot" aria-selected="true">🤖 С ботом</button>
        <button role="tab" data-mode="friend" aria-selected="false">👥 С другом</button>
      </div>
      <div id="ck-mode"></div>
    </div>`;

  const show = () => {
    stop?.();
    stop = null;
    $$('[data-mode]', content).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === mode)));
    const pane = document.createElement('div');
    $('#ck-mode', content).replaceChildren(pane);
    if (mode === 'friend') { stop = renderPvpMenu(pane, 'ck'); return; }
    pane.innerHTML = `
      <div class="pvp-menu">
        <p class="note game-hint">Русские шашки: бить обязательно, дамка ходит по всей диагонали. Бот играет по тем же правилам.</p>
        <div class="param-group"><span class="plabel">Уровень бота</span>
          <div class="opts" role="group">${SKILLS.map(([id, label]) => `<button class="ch" data-skill="${id}" aria-pressed="${id === skill}">${label}</button>`).join('')}</div>
        </div>
        <button class="btn" id="ck-play">⚪ Играть с ботом</button>
      </div>`;
    $$('[data-skill]', pane).forEach((b) => {
      b.onclick = () => { skill = b.dataset.skill; $$('[data-skill]', pane).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
    });
    $('#ck-play', pane).onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try { await startSolo('ck', skill); } catch (err) { toast(err.message || 'Не удалось начать партию'); }
      if (pane.isConnected) btn.disabled = false;
    };
  };

  $$('[data-mode]', content).forEach((b) => { b.onclick = () => { if (mode !== b.dataset.mode) { mode = b.dataset.mode; show(); } }; });
  show();
}

/* ------------------------------------------------------------ доска */

registerPvpGame('ck', {
  mount({ host, send }) {
    host.innerHTML = '<div class="ck-pane"><div class="wmsg" id="ck-msg" role="status" aria-live="polite"></div><div class="ck-board" id="ck-board"></div><div class="ck-score" id="ck-score"></div></div>';
    let g = null;
    let prefix = []; // уже выбранные клетки хода
    let lastSeq = -1;
    let sending = false;

    const candidates = () => (g?.myTurn ? g.legal.filter((p) => prefix.every((sq, k) => p[k] === sq)) : []);
    const nexts = () => new Set(candidates().filter((p) => p.length > prefix.length).map((p) => p[prefix.length]));
    const origins = () => new Set(g?.myTurn ? g.legal.map((p) => p[0]) : []);

    const draw = () => {
      if (!g) return;
      const flip = g.myColor === 'b';
      const targets = prefix.length ? nexts() : new Set();
      const movable = prefix.length ? new Set() : origins();
      const lastPath = new Set(g.last ? g.last.path : []);
      const cells = [];
      for (let dr = 0; dr < 8; dr += 1) {
        for (let dc = 0; dc < 8; dc += 1) {
          const r = flip ? 7 - dr : dr;
          const c = flip ? 7 - dc : dc;
          const i = r * 8 + c;
          if ((r + c) % 2 === 0) { cells.push('<div class="ck-sq light"></div>'); continue; }
          const piece = g.board[i];
          const cls = ['ck-sq', 'dark'];
          if (lastPath.has(i)) cls.push('last');
          if (targets.has(i)) cls.push('target');
          if (prefix[0] === i) cls.push('picked');
          if (movable.has(i)) cls.push('movable');
          const inner = piece ? `<i class="ck-piece ${piece.toLowerCase()} ${piece === piece.toUpperCase() ? 'king' : ''} ${i === (g.last?.path[g.last.path.length - 1]) && g.seq !== lastSeq ? 'pop' : ''}"></i>` : '';
          cells.push(`<button class="${cls.join(' ')}" data-sq="${i}" aria-label="${name(i)}${piece ? `, ${piece.toLowerCase() === 'w' ? 'белая' : 'чёрная'} ${piece === piece.toUpperCase() ? 'дамка' : 'шашка'}` : ''}">${inner}</button>`);
        }
      }
      $('#ck-board', host).innerHTML = cells.join('');
      $('#ck-score', host).innerHTML = `<span>⚪ ${g.counts.w}</span><span>⚫ ${g.counts.b}</span>`;
      $('#ck-msg', host).textContent = g.finished ? '' : (g.myTurn
        ? (g.mustCapture ? 'Ваш ход: нужно бить!' : 'Ваш ход')
        : 'Ход соперника…');
      $$('[data-sq]', host).forEach((b) => { b.onclick = () => click(Number(b.dataset.sq)); });
    };

    const click = async (sq) => {
      if (!g?.myTurn || sending) return;
      const next = nexts();
      if (prefix.length === 0) {
        if (!origins().has(sq)) { if (g.board[sq]) toast(g.mustCapture ? 'Нужно бить другой фигурой' : 'Этой фигурой сейчас ходить нельзя'); return; }
        prefix = [sq]; haptic('light'); draw(); return;
      }
      if (sq === prefix[0] && prefix.length === 1) { prefix = []; draw(); return; }
      if (prefix.length === 1 && origins().has(sq) && !next.has(sq)) { prefix = [sq]; haptic('light'); draw(); return; } // выбрали другую фигуру
      if (!next.has(sq)) return;
      prefix = [...prefix, sq];
      const complete = g.legal.find((p) => p.length === prefix.length && p.every((x, k) => x === prefix[k]));
      if (!complete) { haptic('light'); draw(); return; } // цепочка продолжается
      sending = true;
      const path = prefix;
      prefix = [];
      haptic('medium');
      await send({ type: 'move', path });
      sending = false;
      draw();
    };

    return {
      update(data) {
        if (!g || data.seq !== g.seq) prefix = []; // позиция изменилась (ход соперника, реванш): выбор сбрасывается
        const prevSeq = lastSeq;
        g = data;
        draw();
        if (data.seq !== prevSeq && data.last && !data.myTurn === false && prevSeq !== -1) haptic('light');
        lastSeq = data.seq;
      },
    };
  },

  endText(g, room) {
    const me = room.mySeat;
    if (g.winner === -1) return { text: g.reason === 'repetition' ? 'Ничья: позиция повторилась трижды.' : 'Ничья: 15 ходов дамками без взятий.', kind: 'draw' };
    if (g.winner === me) {
      return { text: g.reason === 'left' ? 'Соперник вышел - победа за вами!' : g.reason === 'timeout' ? 'Соперник не отвечает - победа за вами!' : g.reason === 'blocked' ? 'У соперника нет ходов - вы выиграли! 🎉' : 'Вы выиграли! 🎉', kind: 'win' };
    }
    return { text: g.reason === 'timeout' ? 'Время вышло - победа соперника.' : g.reason === 'blocked' ? 'У вас не осталось ходов - победа соперника.' : 'Соперник выиграл.', kind: 'lose' };
  },
});
