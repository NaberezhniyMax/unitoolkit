import { api } from '../api.js';
import { $, esc, fmtNum } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';
import { MIN_BET, betPicker, balanceHtml, setBalanceText, noFunds } from './bet.js';
import { confetti, floatText } from './fx.js';

/* Блэкджек против дилера. Колода и все решения - на сервере; ставки идут с общего баланса с ботом. */

// delay - задержка анимации раздачи (сек); null - карта уже была на столе. flip - карта дилера переворачивается.
const card = (c, delay = null, flip = false) => {
  const anim = flip ? ' flip' : delay !== null ? ' deal' : '';
  const style = delay !== null ? ` style="animation-delay:${delay}s"` : '';
  return c ? `<span class="pcard ${c.red ? 'red' : ''}${anim}"${style}>${esc(c.rank)}<i>${esc(c.suit)}</i></span>` : `<span class="pcard back"${delay !== null ? ` style="animation-delay:${delay}s" ` : ''} ${delay !== null ? 'data-deal' : ''}></span>`;
};

export async function renderBlackjack(content) {
  const picker = betPicker(50);
  let view = null;
  let busy = false;
  let shown = { player: 0, dealer: 0, hiddenDealer: false }; // что уже лежит на столе - анимируем только новые карты
  let shownBalance = null;

  content.innerHTML = '<div class="center-box" style="min-height:40vh"><div class="spinner"></div></div>';
  try {
    view = await api.games.bjState();
  } catch (err) {
    content.innerHTML = `<div class="banner err"><span>${esc(err.message || 'Не удалось загрузить игру')}</span></div>`;
    return;
  }

  const table = () => {
    let step = 0;
    const next = () => { const d = step * 0.18; step += 1; return d; };
    const player = view.player.map((c, i) => card(c, i >= shown.player ? next() : null)).join('');
    const dealer = view.dealer.map((c, i) => {
      if (i < shown.dealer) return card(c, null, Boolean(c) && shown.hiddenDealer && i === 1);
      return card(c, next());
    }).join('');
    shown = { player: view.player.length, dealer: view.dealer.length, hiddenDealer: view.dealer.some((c) => !c) };
    return `
    <div class="bj-table">
      <div class="bj-side"><span class="who">Дилер ${view.dealerScore !== null && view.dealerScore !== undefined ? `· ${view.dealerScore}` : ''}</span><div class="hand">${dealer}</div></div>
      <div class="bj-side"><span class="who">Вы · ${view.playerScore} · ставка ${fmtNum(view.bet)}</span><div class="hand">${player}</div></div>
    </div>`;
  };

  // Баланс в шапке плавно "докручивается" до нового значения после перерисовки экрана.
  const bal = () => balanceHtml(shownBalance ?? view.balance);
  const settleBalance = () => { if (shownBalance !== view.balance) { setBalanceText(content, view.balance); shownBalance = view.balance; } };

  const draw = () => {
    if (view.status === 'idle' || (!view.player && view.status !== 'playing')) {
      const funds = view.balance >= MIN_BET;
      shown = { player: 0, dealer: 0, hiddenDealer: false };
      content.innerHTML = `<div class="game-wrap">${bal()}
        <p class="note game-hint">Наберите 21 или больше дилера, не перебрав. Дилер берёт карты до 17. Блэкджек платит 3:2.</p>
        ${funds ? `${picker.html()}<button class="btn" id="deal">Раздать карты</button>` : noFunds()}</div>`;
      if (funds) { picker.bind(content); $('#deal', content).onclick = deal; }
      shownBalance = view.balance;
      return;
    }

    if (view.status === 'playing') {
      content.innerHTML = `<div class="game-wrap">${bal()}${table()}
        <div class="row"><button class="btn" id="hit">Взять карту</button><button class="btn alt" id="stand">Хватит</button></div></div>`;
      settleBalance();
      $('#hit', content).onclick = () => act(api.games.bjHit);
      $('#stand', content).onclick = () => act(api.games.bjStand);
      return;
    }

    const r = view.result || {};
    const sign = r.delta > 0 ? '+' : r.delta < 0 ? '−' : '';
    content.innerHTML = `<div class="game-wrap">${bal()}${table()}
      <div class="wresult ${r.kind === 'win' ? 'win' : r.kind === 'lose' ? 'lose' : ''}"><b>${esc(r.text || '')}</b><span>${sign}${fmtNum(Math.abs(r.delta || 0))}</span></div>
      <button class="btn" id="again">Ещё раз</button></div>`;
    $('#again', content).onclick = () => { view = { status: 'idle', balance: view.balance }; draw(); };
    settleBalance();
    haptic(r.kind === 'win' ? 'success' : r.kind === 'lose' ? 'error' : 'light');
    if (r.kind === 'win') setTimeout(() => { confetti($('.bj-table', content), { count: 50 }); floatText($('.bj-table', content), `+${fmtNum(r.delta)}`, 'good'); }, 650);
    else if (r.kind === 'lose') floatText($('.bj-table', content), `−${fmtNum(Math.abs(r.delta))}`, 'bad');
  };

  async function act(fn) {
    if (busy) return;
    busy = true;
    try {
      view = await fn();
    } catch (err) {
      toast(err.message || 'Ошибка');
      if (err.code === 'no_game') view = { status: 'idle', balance: view.balance };
    }
    busy = false;
    draw();
  }

  async function deal() {
    const bet = picker.get();
    if (!Number.isInteger(bet) || bet < MIN_BET) { toast(`Минимальная ставка - ${MIN_BET}`); return; }
    if (bet > view.balance) { toast('Недостаточно средств на балансе'); return; }
    await act(() => api.games.bjDeal(bet));
  }

  draw();
}
