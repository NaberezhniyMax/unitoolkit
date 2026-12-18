import { api } from '../api.js';
import { $, $$, esc, fmtNum } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';
import { MIN_BET, balanceHtml, setBalanceText, noFunds } from './bet.js';
import { confetti, floatText, playClass, reducedMotion } from './fx.js';

/* Европейская рулетка (0-36). Ставки - во внутренней валюте, баланс общий с ботом.
   Результат определяет сервер; колесо и шарик только анимируют готовый итог. */

const ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const colorOf = (n) => (n === 0 ? 'green' : RED.has(n) ? 'red' : 'black');
const CHIPS = [10, 100, 500, 1000];
const STEP = 360 / ORDER.length;

const short = (n) => (n >= 1000 ? `${Math.round(n / 100) / 10}k`.replace('.0k', 'k') : String(n));
const keyOf = (type, value) => `${type}:${value}`;

function wheelSvg() {
  const cx = 100; const cy = 100; const rOut = 96; const rIn = 66;
  const pt = (r, deg) => { const a = (deg - 90) * (Math.PI / 180); return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
  const fill = { red: '#C62828', black: '#1A1A1F', green: '#1E8E4E' };
  const parts = ORDER.map((n, i) => {
    const a0 = i * STEP - STEP / 2;
    const a1 = i * STEP + STEP / 2;
    const [x0, y0] = pt(rOut, a0); const [x1, y1] = pt(rOut, a1);
    const [x2, y2] = pt(rIn, a1); const [x3, y3] = pt(rIn, a0);
    const [tx, ty] = pt(81, i * STEP);
    return `<path d="M${x0} ${y0} A${rOut} ${rOut} 0 0 1 ${x1} ${y1} L${x2} ${y2} A${rIn} ${rIn} 0 0 0 ${x3} ${y3} Z" fill="${fill[colorOf(n)]}" stroke="#C9A24B" stroke-width=".6"/>
      <text x="${tx}" y="${ty}" transform="rotate(${i * STEP} ${tx} ${ty})" text-anchor="middle" dominant-baseline="central" font-size="7.4" font-weight="700" fill="#fff">${n}</text>`;
  }).join('');
  return `<svg viewBox="0 0 200 200" aria-hidden="true">
    <circle cx="100" cy="100" r="99" fill="#2A1B0E" stroke="#C9A24B" stroke-width="1.5"/>
    ${parts}
    <circle cx="100" cy="100" r="64" fill="#3A2812" stroke="#C9A24B" stroke-width="1"/>
    <circle cx="100" cy="100" r="44" fill="url(#rhub)"/>
    <defs><radialGradient id="rhub"><stop offset="0" stop-color="#F3D98B"/><stop offset="1" stop-color="#9A7425"/></radialGradient></defs>
  </svg>`;
}

export async function renderRoulette(content, screen) {
  const game = { bets: new Map(), history: [], last: null, chip: 100, balance: 0, spinning: false, wheelRot: 0, ballRot: 0 };

  content.innerHTML = '<div class="center-box" style="min-height:40vh"><div class="spinner"></div></div>';
  try {
    game.balance = (await api.games.wallet()).balance;
  } catch (err) {
    content.innerHTML = `<div class="banner err"><span>${esc(err.message || 'Не удалось загрузить игру')}</span></div>`;
    return;
  }

  const total = () => [...game.bets.values()].reduce((sum, b) => sum + b.amount, 0);

  const cell = (type, value, label, cls = '', style = '') => {
    const bet = game.bets.get(keyOf(type, value));
    return `<button class="rcell ${cls}" data-type="${type}" data-value="${value}" style="${style}" aria-label="${esc(label)}">
      <span>${label}</span>${bet ? `<i class="rchip" style="--c:${bet.amount >= 500 ? '#7B5CFF' : bet.amount >= 100 ? '#1C8C4E' : '#D6A21E'}">${short(bet.amount)}</i>` : ''}</button>`;
  };

  const tableHtml = () => {
    let nums = '';
    for (let r = 0; r < 12; r += 1) {
      for (let c = 1; c <= 3; c += 1) {
        const n = r * 3 + c;
        nums += cell('straight', n, n, `num ${colorOf(n)}`, `grid-row:${r + 2};grid-column:${c + 1}`);
      }
    }
    const dozens = [1, 2, 3].map((d) => cell('dozen', d, `${d * 12 - 11}-${d * 12}`, 'out dozen', `grid-row:${(d - 1) * 4 + 2}/span 4;grid-column:1`)).join('');
    const cols = [1, 2, 3].map((c) => cell('column', c, '2:1', 'out', `grid-row:14;grid-column:${c + 1}`)).join('');
    return `<div class="rtable">
      ${cell('straight', 0, 0, 'num green zero', 'grid-row:1;grid-column:1/span 4')}
      ${dozens}${nums}${cols}
    </div>
    <div class="rout">
      ${cell('half', 'low', '1-18', 'out')}${cell('parity', 'even', 'Чёт', 'out')}${cell('color', 'red', 'Красное', 'out red')}
      ${cell('color', 'black', 'Чёрное', 'out black')}${cell('parity', 'odd', 'Нечёт', 'out')}${cell('half', 'high', '19-36', 'out')}
    </div>`;
  };

  const historyHtml = () => (game.history.length
    ? game.history.slice(0, 12).map((n, i) => `<span class="hdot ${colorOf(n)} ${i === 0 ? 'new' : ''}">${n}</span>`).join('')
    : '<span class="note">История выпавших чисел появится здесь</span>');

  const draw = () => {
    if (game.balance < MIN_BET && !total()) {
      content.innerHTML = `<div class="game-wrap">${balanceHtml(game.balance)}${noFunds()}</div>`;
      return;
    }
    content.innerHTML = `
      <div class="game-wrap roulette">
        ${balanceHtml(game.balance)}
        <div class="wheel-box" id="wheel-box">
          <div class="wheel-pointer"></div>
          <div class="wheel-rot" id="wheel-rot" style="transform:rotate(${game.wheelRot}deg)">${wheelSvg()}</div>
          <div class="ball-rot" id="ball-rot" style="transform:rotate(${game.ballRot}deg)"><i></i></div>
          <div class="wheel-result" id="wheel-result" aria-live="polite"></div>
        </div>
        <div class="rhist" id="rhist">${historyHtml()}</div>
        <div class="chips" role="group" aria-label="Номинал фишки">
          ${CHIPS.map((c) => `<button class="chip ${c === game.chip ? 'on' : ''}" data-chip="${c}" aria-pressed="${c === game.chip}">${short(c)}</button>`).join('')}
        </div>
        <label class="bet-field"><span>Своя фишка</span><input id="chip-input" type="number" inputmode="numeric" min="${MIN_BET}" step="1" placeholder="${game.chip}" autocomplete="off" aria-label="Своя сумма фишки"></label>
        <div id="rboard">${tableHtml()}</div>
        <div class="rsum"><span>Ставок на сумму</span><b id="rtotal">${fmtNum(total())}</b></div>
        <div class="row">
          <button class="btn alt small" id="r-undo">↶ Отменить</button>
          <button class="btn alt small" id="r-clear">Очистить</button>
          <button class="btn alt small" id="r-repeat" ${game.last ? '' : 'disabled'}>Повторить</button>
        </div>
        <button class="btn spin-btn" id="r-spin">🎡 Крутить</button>
      </div>`;
  };

  const refreshBoard = () => {
    $('#rboard', content).innerHTML = tableHtml();
    $('#rtotal', content).textContent = fmtNum(total());
  };

  const addBet = (type, value) => {
    const need = total() + game.chip;
    if (need > game.balance) { toast('Недостаточно средств на балансе'); haptic('warning'); return; }
    const key = keyOf(type, value);
    const bet = game.bets.get(key) || { type, value: type === 'straight' || type === 'dozen' || type === 'column' ? Number(value) : value, amount: 0 };
    if (!game.bets.has(key) && game.bets.size >= 24) { toast('Не больше 24 ставок за раунд'); return; }
    bet.amount += game.chip;
    game.bets.set(key, bet);
    game.undo = [...(game.undo || []), { key, amount: game.chip }];
    haptic('light');
    refreshBoard();
    const el = $(`[data-type="${type}"][data-value="${value}"]`, content);
    playClass(el, 'chip-drop');
  };

  const undo = () => {
    const last = (game.undo || []).pop();
    if (!last) return;
    const bet = game.bets.get(last.key);
    if (!bet) return;
    bet.amount -= last.amount;
    if (bet.amount <= 0) game.bets.delete(last.key);
    refreshBoard();
  };

  const wheelTargets = (number) => {
    const k = ORDER.indexOf(number);
    const wheel = Math.ceil(game.wheelRot / 360) * 360 + 360 * 5 + ((360 - k * STEP) % 360);
    const ball = -(Math.ceil(Math.abs(game.ballRot) / 360) * 360 + 360 * 7);
    return { wheel, ball };
  };

  const spin = async () => {
    if (game.spinning) return;
    const amount = total();
    if (!amount) { toast('Сначала сделайте ставки'); haptic('warning'); return; }
    if ([...game.bets.values()].some((b) => b.amount < MIN_BET)) { toast(`Минимальная ставка на позицию - ${MIN_BET}`); return; }
    game.spinning = true;
    // ставка есть - поднимаем экран к колесу, чтобы был виден розыгрыш
    content.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
    const bets = [...game.bets.values()].map((b) => ({ type: b.type, value: b.value, amount: b.amount }));
    $$('#r-spin, #r-undo, #r-clear, #r-repeat', content).forEach((b) => { b.disabled = true; });

    let res;
    try {
      res = await api.games.rouletteSpin(bets);
    } catch (err) {
      toast(err.message || 'Ошибка');
      game.spinning = false;
      draw();
      return;
    }

    game.last = bets;
    const { wheel, ball } = wheelTargets(res.number);
    const dur = reducedMotion() ? 0.4 : 5.2;
    const wheelEl = $('#wheel-rot', content);
    const ballEl = $('#ball-rot', content);
    wheelEl.style.transition = `transform ${dur}s cubic-bezier(.12,.62,.12,1)`;
    ballEl.style.transition = `transform ${dur - 0.4}s cubic-bezier(.2,.55,.15,1)`;
    // следующий кадр - иначе браузер не запустит переход
    requestAnimationFrame(() => { wheelEl.style.transform = `rotate(${wheel}deg)`; ballEl.style.transform = `rotate(${ball}deg)`; });
    game.wheelRot = wheel;
    game.ballRot = ball;
    haptic('light');

    await new Promise((resolve) => { setTimeout(resolve, dur * 1000 + 150); });
    if (!content.isConnected) return;

    game.history.unshift(res.number);
    game.balance = res.balance;
    game.bets.clear();
    game.undo = [];
    game.spinning = false;
    setBalanceText(content, res.balance);
    $('#rhist', content).innerHTML = historyHtml();
    $('#r-spin', content).disabled = false;
    refreshBoard();

    const resultEl = $('#wheel-result', content);
    resultEl.className = `wheel-result show ${res.color}`;
    resultEl.innerHTML = `<b>${res.number}</b><span>${res.color === 'red' ? 'красное' : res.color === 'black' ? 'чёрное' : 'зеро'}</span>`;
    $(`[data-type="straight"][data-value="${res.number}"]`, content)?.classList.add('hit');

    const box = $('#wheel-box', content);
    if (res.payout > res.totalBet) {
      floatText(box, `+${fmtNum(res.delta)}`, 'good');
      confetti(box, { count: res.delta >= res.totalBet * 5 ? 80 : 40 });
      haptic('success');
    } else if (res.payout === 0) {
      floatText(box, `−${fmtNum(res.totalBet)}`, 'bad');
      haptic('error');
    } else {
      floatText(box, res.delta === 0 ? '±0' : `−${fmtNum(-res.delta)}`, res.delta === 0 ? 'good' : 'bad');
    }
    $('#r-repeat', content).disabled = false;
    $('#r-undo', content).disabled = false;
    $('#r-clear', content).disabled = false;
    if (game.balance < MIN_BET) setTimeout(draw, 1800);
  };

  const chipInput = $('#chip-input', content);
  if (chipInput) {
    chipInput.addEventListener('change', () => {
      const n = Math.floor(Number(chipInput.value));
      if (!chipInput.value.trim()) return;
      game.chip = Number.isFinite(n) && n >= MIN_BET ? n : MIN_BET;
      chipInput.value = String(game.chip);
      $$('[data-chip]', content).forEach((b) => { const on = Number(b.dataset.chip) === game.chip; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    });
  }

  content.addEventListener('click', (e) => {
    if (game.spinning) return;
    const chip = e.target.closest('[data-chip]');
    if (chip) {
      game.chip = Number(chip.dataset.chip);
      if (chipInput) chipInput.value = '';
      $$('[data-chip]', content).forEach((b) => { b.classList.toggle('on', b === chip); b.setAttribute('aria-pressed', String(b === chip)); });
      haptic('light');
      return;
    }
    const target = e.target.closest('.rcell');
    if (target) { $$('.rcell.hit', content).forEach((x) => x.classList.remove('hit')); addBet(target.dataset.type, target.dataset.value); return; }
    if (e.target.closest('#r-undo')) undo();
    else if (e.target.closest('#r-clear')) { game.bets.clear(); game.undo = []; refreshBoard(); } else if (e.target.closest('#r-repeat') && game.last) {
      game.bets.clear();
      let sum = 0;
      game.last.forEach((b) => { if (sum + b.amount <= game.balance) { sum += b.amount; game.bets.set(keyOf(b.type, b.value), { ...b }); } });
      game.undo = [...game.bets.entries()].map(([key, b]) => ({ key, amount: b.amount }));
      refreshBoard();
    } else if (e.target.closest('#r-spin')) spin();
  });

  screen.onClose = () => { game.spinning = false; };
  draw();
}
