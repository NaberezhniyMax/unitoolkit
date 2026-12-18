import { api } from '../api.js';
import { $, esc, fmtNum } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';
import { MIN_BET, betPicker, balanceHtml, setBalanceText, noFunds } from './bet.js';
import { confetti, floatText, wait, reducedMotion } from './fx.js';

/* Блэкджек против дилера. Колода и все решения - на сервере; ставки идут с общего баланса с ботом.
   Сервер отвечает сразу итогом хода, а здесь он "проигрывается" по шагам: карта вылетает из колоды,
   скрытая карта дилера переворачивается, дилер добирает по одной карте, и только потом показывается итог. */

const POINTS = (rank) => (rank === 'A' ? 11 : ['J', 'Q', 'K'].includes(rank) ? 10 : Number(rank));

function score(cards) {
  let total = 0;
  let aces = 0;
  cards.forEach((c) => { total += POINTS(c.rank); if (c.rank === 'A') aces += 1; });
  while (total > 21 && aces > 0) { total -= 10; aces -= 1; }
  return total;
}

const faceHtml = (c) => `${esc(c.rank)}<i>${esc(c.suit)}</i>`;

/** Карта с двумя сторонами: переворот - обычный CSS-переход (поворот по оси Y). */
function makeCard(c) {
  const el = document.createElement('span');
  el.className = 'pc';
  el.innerHTML = `<span class="pc-in${c ? '' : ' down'}"><span class="pf${c?.red ? ' red' : ''}">${c ? faceHtml(c) : ''}</span><span class="pb"></span></span>`;
  return el;
}

/** Карта вылетает из колоды в свою позицию на столе. */
function fly(el, deck) {
  if (reducedMotion() || !el.animate || !deck) return Promise.resolve();
  const a = deck.getBoundingClientRect();
  const b = el.getBoundingClientRect();
  const dx = a.left + a.width / 2 - (b.left + b.width / 2);
  const dy = a.top + a.height / 2 - (b.top + b.height / 2);
  const tilt = dx > 0 ? 16 : -16;
  return el.animate([
    { transform: `translate(${dx}px,${dy}px) rotate(${tilt}deg) scale(.72)`, opacity: 0.2 },
    { opacity: 1, offset: 0.18 },
    { transform: 'translate(0,0) rotate(-2deg) scale(1.07)', opacity: 1, offset: 0.82 },
    { transform: 'none', opacity: 1 },
  ], { duration: 620, easing: 'cubic-bezier(.22,.8,.3,1)', fill: 'backwards' }).finished.catch(() => {});
}

/** Карты уходят обратно в колоду перед новой раздачей. */
function sweep(cards, deck) {
  if (reducedMotion() || !deck) return Promise.resolve();
  const a = deck.getBoundingClientRect();
  const jobs = cards.map(({ el }, i) => {
    const b = el.getBoundingClientRect();
    const dx = a.left + a.width / 2 - (b.left + b.width / 2);
    const dy = a.top + a.height / 2 - (b.top + b.height / 2);
    return el.animate([
      { transform: 'none', opacity: 1 },
      { transform: `translate(${dx}px,${dy}px) rotate(14deg) scale(.7)`, opacity: 0 },
    ], { duration: 380, delay: i * 45, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' }).finished.catch(() => {});
  });
  return Promise.all(jobs);
}

export async function renderBlackjack(content) {
  const picker = betPicker(100);
  let view = null;
  let busy = false;
  let shownBalance = null;
  let T = null; // что лежит на столе: { player: [{el, c}], dealer: [...], refs }

  const live = () => content.isConnected;

  content.innerHTML = '<div class="center-box" style="min-height:40vh"><div class="spinner"></div></div>';
  try {
    view = await api.games.bjState();
  } catch (err) {
    content.innerHTML = `<div class="banner err"><span>${esc(err.message || 'Не удалось загрузить игру')}</span></div>`;
    return;
  }

  const bal = () => balanceHtml(shownBalance ?? view.balance);
  const settleBalance = () => { if (shownBalance !== view.balance) { setBalanceText(content, view.balance); shownBalance = view.balance; } };

  const shell = () => {
    content.innerHTML = `<div class="game-wrap">${bal()}<div id="bj-stage"></div><div id="bj-ctrl" class="bj-ctrl"></div></div>`;
    T = null;
  };

  /* ---------------------------------------------------------- стол */

  const buildTable = () => {
    $('#bj-stage', content).innerHTML = `
      <div class="bj-table">
        <div class="bj-deck" aria-hidden="true"><i></i><i></i><i></i></div>
        <div class="bj-side"><span class="who">Дилер <b id="bj-ds"></b></span><div class="hand" id="bj-dealer"></div></div>
        <div class="bj-side"><span class="who">Вы <b id="bj-ps"></b> · ставка ${fmtNum(view.bet)}</span><div class="hand" id="bj-player"></div></div>
      </div>`;
    T = {
      player: [], dealer: [],
      hands: { player: $('#bj-player', content), dealer: $('#bj-dealer', content) },
      deck: $('.bj-deck', content),
      table: $('.bj-table', content),
    };
  };

  const updateScores = () => {
    $('#bj-ps', content).textContent = T.player.length ? `· ${score(T.player.map((x) => x.c))}` : '';
    const hidden = T.dealer.some((x) => !x.c);
    $('#bj-ds', content).textContent = T.dealer.length && !hidden ? `· ${score(T.dealer.map((x) => x.c))}` : '';
  };

  const deckNudge = () => {
    if (reducedMotion() || !T.deck.animate) return;
    T.deck.animate([{ transform: 'none' }, { transform: 'translate(-3px,2px) rotate(-2deg)' }, { transform: 'none' }], { duration: 240, easing: 'ease-out' });
  };

  /** Кладёт карту на стол. Возвращает промис, который завершится, когда карта приземлится. */
  const put = (side, c, { instant = false } = {}) => {
    const el = makeCard(c);
    T.hands[side].append(el);
    T.hands[side].classList.toggle('tight', T.hands[side].children.length > 4);
    T[side].push({ el, c });
    if (instant) { updateScores(); return Promise.resolve(); }
    deckNudge();
    haptic('light');
    return fly(el, T.deck).then(() => { if (live()) updateScores(); });
  };

  const reveal = async (entry, c) => {
    entry.c = c;
    const pf = $('.pf', entry.el);
    pf.innerHTML = faceHtml(c);
    pf.classList.toggle('red', Boolean(c.red));
    void entry.el.offsetWidth;
    $('.pc-in', entry.el).classList.remove('down');
    haptic('light');
    await wait(620);
    if (live()) updateScores();
  };

  /** Приводит стол к новому состоянию, показывая каждое действие по очереди. */
  async function play(next, { instant = false } = {}) {
    const fresh = !T;
    if (fresh) buildTable();

    if (instant) {
      next.player.forEach((c) => put('player', c, { instant: true }));
      next.dealer.forEach((c) => put('dealer', c, { instant: true }));
      return;
    }

    if (fresh) {
      // раздача по кругу: вам, дилеру, вам, дилеру (вторая карта дилера - рубашкой вверх)
      await Promise.all([
        put('player', next.player[0]),
        wait(300).then(() => put('dealer', next.dealer[0])),
        wait(600).then(() => put('player', next.player[1])),
        wait(900).then(() => put('dealer', null)),
      ]);
      await wait(250);
    } else {
      for (const c of next.player.slice(T.player.length)) {
        // eslint-disable-next-line no-await-in-loop
        await put('player', c);
        // eslint-disable-next-line no-await-in-loop
        await wait(180);
      }
    }
    if (!live()) return;

    // раунд закончился: дилер открывает карту и добирает до 17
    const hole = T.dealer[1];
    if (hole && !hole.c && next.dealer[1]) {
      await wait(fresh ? 350 : 450);
      await reveal(hole, next.dealer[1]);
    }
    for (const c of next.dealer.slice(T.dealer.length)) {
      // eslint-disable-next-line no-await-in-loop
      await wait(520);
      if (!live()) return;
      // eslint-disable-next-line no-await-in-loop
      await put('dealer', c);
    }
    updateScores();
  }

  /* ------------------------------------------------------- управление */

  const drawIdle = () => {
    const funds = view.balance >= MIN_BET;
    T = null;
    $('#bj-stage', content).innerHTML = '<p class="note game-hint">Наберите 21 или больше дилера, не перебрав. Дилер берёт карты до 17. Блэкджек платит 3:2.</p>';
    $('#bj-ctrl', content).innerHTML = funds ? `${picker.html()}<button class="btn" id="deal">Раздать карты</button>` : noFunds();
    if (funds) { picker.bind(content); $('#deal', content).onclick = deal; }
    shownBalance = view.balance;
  };

  const drawControls = () => {
    const ctrl = $('#bj-ctrl', content);
    if (view.status === 'playing') {
      ctrl.innerHTML = '<div class="row"><button class="btn" id="hit">Взять карту</button><button class="btn alt" id="stand">Хватит</button></div>';
      $('#hit', content).onclick = () => act(api.games.bjHit);
      $('#stand', content).onclick = () => act(api.games.bjStand);
      return;
    }
    const r = view.result || {};
    const sign = r.delta > 0 ? '+' : r.delta < 0 ? '−' : '';
    ctrl.innerHTML = `
      <div class="wresult ${r.kind === 'win' ? 'win' : r.kind === 'lose' ? 'lose' : ''}"><b>${esc(r.text || '')}</b><span>${sign}${fmtNum(Math.abs(r.delta || 0))}</span></div>
      <button class="btn" id="again">Ещё раз</button>`;
    $('#again', content).onclick = async (e) => {
      e.currentTarget.disabled = true;
      await sweep([...T.player, ...T.dealer], T.deck);
      if (!live()) return;
      view = { status: 'idle', balance: view.balance };
      drawIdle();
    };
    settleBalance();
    haptic(r.kind === 'win' ? 'success' : r.kind === 'lose' ? 'error' : 'light');
    if (r.kind === 'win') { confetti($('.bj-table', content), { count: 50 }); floatText($('.bj-table', content), `+${fmtNum(r.delta)}`, 'good'); }
    else if (r.kind === 'lose') floatText($('.bj-table', content), `−${fmtNum(Math.abs(r.delta))}`, 'bad');
  };

  async function act(fn) {
    if (busy) return;
    busy = true;
    $('#bj-ctrl', content)?.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      view = await fn();
      await play(view);
      if (!live()) return;
      if (view.status === 'done') await wait(250);
      if (live()) drawControls();
    } catch (err) {
      toast(err.message || 'Ошибка');
      if (err.code === 'no_game') { view = { status: 'idle', balance: view.balance }; if (live()) drawIdle(); }
      else if (live() && view.status === 'playing') drawControls();
    }
    busy = false;
  }

  async function deal() {
    const bet = picker.get();
    if (!Number.isInteger(bet) || bet < MIN_BET) { toast(`Минимальная ставка - ${MIN_BET}`); return; }
    if (bet > view.balance) { toast('Недостаточно средств на балансе'); return; }
    $('#bj-ctrl', content).innerHTML = '';
    await act(() => api.games.bjDeal(bet));
  }

  // вход в экран: либо чистый стол, либо продолжение незаконченного раунда
  shell();
  if (view.status === 'playing') {
    await play(view, { instant: true });
    drawControls();
    shownBalance = view.balance;
  } else {
    drawIdle();
  }
}
