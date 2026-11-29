import { state } from '../state.js';
import { esc, fmtNum } from '../util.js';
import { countTo } from './fx.js';

/* Общие куски казино-игр: выбор ставки и строка баланса (баланс общий с игровыми разделами бота). */

export const MIN_BET = 10;
export const PRESETS = [10, 50, 100, 500];

export function syncBalance(balance) {
  if (state.me && Number.isFinite(balance)) state.me.balance = balance;
}

export const balanceHtml = (balance) => `<div class="bal-bar"><span>💰 Баланс</span><b id="bal-val" data-v="${balance}">${fmtNum(balance)}</b></div>`;

export function setBalanceText(root, balance) {
  countTo(root.querySelector('#bal-val'), balance);
  syncBalance(balance);
}

/* Ставка в играх с друзьями: 0 - без ставки. Списывается со всех в начале партии, банк достаётся победителю. */
export const STAKE_PRESETS = [0, 50, 100, 500, 1000];
export const stakeLabel = (v) => (v ? fmtNum(v) : 'Без ставки');
export const stakeChips = (key, current) => `<div class="opts" role="group">${STAKE_PRESETS.map((v) => `<button class="ch" data-opt="${key}" data-v="${v}" aria-pressed="${current === v}">${stakeLabel(v)}</button>`).join('')}</div>`;
export const deltaHtml = (delta) => (Number.isFinite(delta) && delta !== 0
  ? `<span>${delta > 0 ? `+${fmtNum(delta)}` : `−${fmtNum(-delta)}`} 💰 ${delta > 0 ? 'в банк' : 'ставка проиграна'}</span>` : '');

/** Блок выбора ставки. Возвращает { html, bind(root, onChange) , get() }. */
export function betPicker(initial = 50) {
  let bet = initial;
  return {
    get: () => bet,
    html: () => `
      <div class="bet-picker">
        <div class="opts" role="group" aria-label="Ставка">
          ${PRESETS.map((p) => `<button class="ch" data-bet="${p}" aria-pressed="${p === bet}">${p}</button>`).join('')}
        </div>
        <input id="bet-input" type="number" inputmode="numeric" min="${MIN_BET}" placeholder="Своя ставка" value="${PRESETS.includes(bet) ? '' : bet}" autocomplete="off">
      </div>`,
    bind(root) {
      const input = root.querySelector('#bet-input');
      root.querySelectorAll('[data-bet]').forEach((b) => {
        b.onclick = () => {
          bet = Number(b.dataset.bet);
          input.value = '';
          root.querySelectorAll('[data-bet]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        };
      });
      input.addEventListener('input', () => {
        const n = Math.floor(Number(input.value));
        if (Number.isFinite(n) && n > 0) {
          bet = n;
          root.querySelectorAll('[data-bet]').forEach((x) => x.setAttribute('aria-pressed', 'false'));
        }
      });
    },
  };
}

/** Когда ставить нечем: баланс пополняется сам (см. utils/economyStore.js), кнопки "получить баланс" нет. */
export const noFunds = () => `
  <div class="banner">Ставок не осталось. Баланс пополняется сам: +500 каждые 4 часа, пока вы пользуетесь ботом (начисления идут до 2 суток после последнего действия).</div>`;

export { esc };
