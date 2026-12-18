import { state } from '../state.js';
import { esc, fmtNum } from '../util.js';
import { countTo } from './fx.js';

/* Общие куски казино-игр: выбор ставки и строка баланса (баланс общий с игровыми разделами бота). */

export const MIN_BET = 10;
export const PRESETS = [10, 100, 500, 1000];
export const DEFAULT_BET = 100;

export function syncBalance(balance) {
  if (state.me && Number.isFinite(balance)) state.me.balance = balance;
}

export const balanceHtml = (balance) => `<div class="bal-bar"><span>💰 Баланс</span><b id="bal-val" data-v="${balance}">${fmtNum(balance)}</b></div>`;

export function setBalanceText(root, balance) {
  countTo(root.querySelector('#bal-val'), balance);
  syncBalance(balance);
}

/* Ставка в играх с друзьями: 0 - без ставки. Списывается со всех в начале партии, банк достаётся победителю.
   Быстрый выбор кнопками плюс ввод своей суммы (поле .stake-input). */
export const STAKE_PRESETS = [0, 100, 500, 1000];
export const stakeLabel = (v) => (v ? fmtNum(v) : 'Без ставки');
export const stakeInputHtml = (current) => `<input class="stake-input" type="number" inputmode="numeric" min="${MIN_BET}" step="1" placeholder="Своя ставка" value="${current && !STAKE_PRESETS.includes(current) ? current : ''}" autocomplete="off" aria-label="Своя ставка">`;
export const stakeChips = (key, current) => `<div class="opts" role="group">${STAKE_PRESETS.map((v) => `<button class="ch" data-opt="${key}" data-v="${v}" aria-pressed="${current === v}">${stakeLabel(v)}</button>`).join('')}</div>${stakeInputHtml(current)}`;

/** Ввод своей ставки: по окончании ввода зовёт onValue(n) (целое от MIN_BET). Кнопки быстрого выбора при этом снимаются. */
export function bindStakeInput(root, onValue, chipSelector = '[data-opt="bet"]') {
  const input = root.querySelector('.stake-input');
  if (!input) return;
  const commit = () => {
    const n = Math.floor(Number(input.value));
    if (!input.value.trim()) return;
    if (!Number.isFinite(n) || n < MIN_BET) { input.value = String(MIN_BET); onValue(MIN_BET); } else onValue(n);
    root.querySelectorAll(chipSelector).forEach((x) => x.setAttribute('aria-pressed', 'false'));
  };
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
  root.querySelectorAll(chipSelector).forEach((b) => b.addEventListener('click', () => { input.value = ''; }));
}
export const deltaHtml = (delta) => (Number.isFinite(delta) && delta !== 0
  ? `<span>${delta > 0 ? `+${fmtNum(delta)}` : `−${fmtNum(-delta)}`} 💰 ${delta > 0 ? 'в банк' : 'ставка проиграна'}</span>` : '');

/** Блок выбора ставки: поле для ввода суммы + быстрые кнопки. Возвращает { html, bind(root), get() }. */
export function betPicker(initial = DEFAULT_BET) {
  let bet = initial;
  let input = null;
  const read = () => {
    const n = Math.floor(Number(input?.value));
    return Number.isFinite(n) && n > 0 ? n : bet;
  };
  return {
    get: () => (input ? read() : bet),
    html: () => `
      <div class="bet-picker">
        <label class="bet-field"><span>Ставка</span><input id="bet-input" type="number" inputmode="numeric" min="${MIN_BET}" step="1" value="${bet}" autocomplete="off" aria-label="Ставка"></label>
        <div class="opts" role="group" aria-label="Быстрый выбор ставки">
          ${PRESETS.map((p) => `<button class="ch" data-bet="${p}" aria-pressed="${p === bet}">${p}</button>`).join('')}
        </div>
      </div>`,
    bind(root) {
      input = root.querySelector('#bet-input');
      const mark = () => {
        const n = read();
        root.querySelectorAll('[data-bet]').forEach((x) => x.setAttribute('aria-pressed', String(Number(x.dataset.bet) === n)));
      };
      root.querySelectorAll('[data-bet]').forEach((b) => {
        b.onclick = () => { bet = Number(b.dataset.bet); input.value = String(bet); mark(); };
      });
      input.addEventListener('input', () => { bet = read(); mark(); });
      // Пустое поле или ставка ниже минимума при выходе из поля исправляются сразу, а не при нажатии «Играть».
      input.addEventListener('blur', () => {
        const n = Math.floor(Number(input.value));
        bet = Number.isFinite(n) && n >= MIN_BET ? n : MIN_BET;
        input.value = String(bet);
        mark();
      });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
      mark();
    },
  };
}

/** Когда ставить нечем: баланс пополняется сам (см. utils/economyStore.js), кнопки "получить баланс" нет.
    Сумма и период берутся из настроек тарифа пользователя (обычный / Premium), а не зашиты в текст. */
const hoursText = (ms) => {
  const h = Math.max(1, Math.round(ms / 3600000));
  return h === 1 ? 'каждый час' : `каждые ${h} ч`;
};
export const noFunds = () => {
  const acc = state.me?.accrual;
  const amount = Number(acc?.amount);
  const interval = Number(acc?.intervalMs);
  const days = Number(acc?.inactivityDays) || 2;
  const when = Number.isFinite(amount) && Number.isFinite(interval) && interval > 0
    ? `+${fmtNum(amount)} ${hoursText(interval)}` : 'по расписанию';
  return `
  <div class="banner">Ставок не осталось. Баланс пополняется сам: ${when}, пока вы пользуетесь ботом (начисления идут до ${days} суток после последнего действия).</div>`;
};

export { esc };
