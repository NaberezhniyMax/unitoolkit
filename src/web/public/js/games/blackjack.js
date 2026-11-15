import { api } from '../api.js';
import { $, esc, fmtNum } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';
import { MIN_BET, betPicker, balanceHtml, setBalanceText, noFunds, claimStart } from './bet.js';

/* Блэкджек против дилера. Колода и все решения - на сервере; ставки идут с общего баланса с ботом. */

const card = (c) => (c ? `<span class="pcard ${c.red ? 'red' : ''}">${esc(c.rank)}<i>${esc(c.suit)}</i></span>` : '<span class="pcard back"></span>');

export async function renderBlackjack(content) {
  const picker = betPicker(50);
  let view = null;
  let busy = false;

  content.innerHTML = '<div class="center-box" style="min-height:40vh"><div class="spinner"></div></div>';
  try {
    view = await api.games.bjState();
  } catch (err) {
    content.innerHTML = `<div class="banner err"><span>${esc(err.message || 'Не удалось загрузить игру')}</span></div>`;
    return;
  }

  const table = () => `
    <div class="bj-table">
      <div class="bj-side"><span class="who">Дилер ${view.dealerScore !== null && view.dealerScore !== undefined ? `· ${view.dealerScore}` : ''}</span><div class="hand">${view.dealer.map(card).join('')}</div></div>
      <div class="bj-side"><span class="who">Вы · ${view.playerScore} · ставка ${fmtNum(view.bet)}</span><div class="hand">${view.player.map(card).join('')}</div></div>
    </div>`;

  const draw = () => {
    if (view.status === 'idle' || (!view.player && view.status !== 'playing')) {
      const funds = view.balance >= MIN_BET;
      content.innerHTML = `<div class="game-wrap">${balanceHtml(view.balance)}
        <p class="note game-hint">Наберите 21 или больше дилера, не перебрав. Дилер берёт карты до 17. Блэкджек платит 3:2.</p>
        ${funds ? `${picker.html()}<button class="btn" id="deal">Раздать карты</button>` : noFunds()}</div>`;
      if (funds) { picker.bind(content); $('#deal', content).onclick = deal; } else $('#claim-btn', content).onclick = () => claimStart(content, (b) => { view = { status: 'idle', balance: b }; draw(); });
      return;
    }

    if (view.status === 'playing') {
      content.innerHTML = `<div class="game-wrap">${balanceHtml(view.balance)}${table()}
        <div class="row"><button class="btn" id="hit">Взять карту</button><button class="btn alt" id="stand">Хватит</button></div></div>`;
      $('#hit', content).onclick = () => act(api.games.bjHit);
      $('#stand', content).onclick = () => act(api.games.bjStand);
      return;
    }

    const r = view.result || {};
    const sign = r.delta > 0 ? '+' : r.delta < 0 ? '−' : '';
    content.innerHTML = `<div class="game-wrap">${balanceHtml(view.balance)}${table()}
      <div class="wresult ${r.kind === 'win' ? 'win' : r.kind === 'lose' ? 'lose' : ''}"><b>${esc(r.text || '')}</b><span>${sign}${fmtNum(Math.abs(r.delta || 0))}</span></div>
      <button class="btn" id="again">Ещё раз</button></div>`;
    $('#again', content).onclick = () => { view = { status: 'idle', balance: view.balance }; draw(); };
    haptic(r.kind === 'win' ? 'success' : r.kind === 'lose' ? 'error' : 'light');
  };

  async function act(fn) {
    if (busy) return;
    busy = true;
    try {
      view = await fn();
      setBalanceText(content, view.balance);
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
