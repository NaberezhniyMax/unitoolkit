import { api } from '../api.js';
import { state } from '../state.js';
import { esc, fmtNum } from '../util.js';
import { toast } from '../ui.js';

/* Общие куски казино-игр: выбор ставки и строка баланса (баланс общий с игровыми разделами бота). */

export const MIN_BET = 10;
export const PRESETS = [10, 50, 100, 500];

export function syncBalance(balance) {
  if (state.me && Number.isFinite(balance)) state.me.balance = balance;
}

export const balanceHtml = (balance) => `<div class="bal-bar"><span>💰 Баланс</span><b id="bal-val">${fmtNum(balance)}</b></div>`;

export function setBalanceText(root, balance) {
  const el = root.querySelector('#bal-val');
  if (el) el.textContent = fmtNum(balance);
  syncBalance(balance);
}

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

/** Кнопка "Получить стартовый баланс", когда ставить уже нечем. */
export async function claimStart(root, onDone) {
  try {
    const res = await api.games.claim();
    setBalanceText(root, res.balance);
    toast('Баланс пополнен');
    onDone?.(res.balance);
  } catch (err) {
    toast(err.message || 'Не удалось пополнить баланс');
  }
}

export const noFunds = () => `
  <div class="banner">Ставок не осталось. Баланс пополняется сам каждые несколько часов, пока вы пользуетесь ботом.</div>
  <button class="btn alt" id="claim-btn">🎁 Получить стартовый баланс</button>`;

export { esc };
