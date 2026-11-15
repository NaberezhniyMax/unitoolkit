import { api } from '../api.js';
import { $, esc, fmtNum } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';
import { MIN_BET, betPicker, balanceHtml, setBalanceText, noFunds, claimStart } from './bet.js';

/* Слот-машина. Итог спина считает сервер (баланс общий с ботом), экран только крутит барабаны. */

const FALLBACK_ICONS = ['🍒', '🍋', '🍇', '🔔', '💎', '7️⃣'];

export async function renderSlots(content, screen) {
  const picker = betPicker(50);
  let spinning = false;
  let balance = 0;
  let paytable = [];
  let timer = null;
  screen.onClose = () => clearInterval(timer);

  content.innerHTML = '<div class="center-box" style="min-height:40vh"><div class="spinner"></div></div>';
  try {
    const [wallet, pay] = await Promise.all([api.games.wallet(), api.games.slotsPaytable()]);
    balance = wallet.balance;
    paytable = pay.symbols || [];
  } catch (err) {
    content.innerHTML = `<div class="banner err"><span>${esc(err.message || 'Не удалось загрузить игру')}</span></div>`;
    return;
  }

  const icons = paytable.length ? paytable.map((s) => s.icon) : FALLBACK_ICONS;

  const draw = () => {
    const funds = balance >= MIN_BET;
    content.innerHTML = `
      <div class="game-wrap">
        ${balanceHtml(balance)}
        <div class="reels" id="reels" aria-live="polite">${[0, 1, 2].map(() => `<div class="reel">${icons[Math.floor(Math.random() * icons.length)]}</div>`).join('')}</div>
        <div class="wmsg" id="slot-msg" role="status"></div>
        ${funds ? `${picker.html()}<button class="btn" id="spin">🎰 Крутить</button>` : noFunds()}
        <details class="paytable"><summary>Таблица выплат</summary>
          <p class="note">Три одинаковых символа - ставка × множитель. Два одинаковых - ставка возвращается. Иначе ставка сгорает.</p>
          ${paytable.map((s) => `<div class="pay-row"><span>${s.icon}${s.icon}${s.icon}</span><b>×${s.payout}</b></div>`).join('')}
        </details>
      </div>`;
    if (funds) { picker.bind(content); $('#spin', content).onclick = spin; } else $('#claim-btn', content).onclick = () => claimStart(content, (b) => { balance = b; draw(); });
  };

  const showReels = (list) => { content.querySelectorAll('.reel').forEach((el, i) => { el.textContent = list[i]; }); };

  async function spin() {
    if (spinning) return;
    const bet = picker.get();
    if (!Number.isInteger(bet) || bet < MIN_BET) { toast(`Минимальная ставка - ${MIN_BET}`); return; }
    if (bet > balance) { toast('Недостаточно средств на балансе'); haptic('warning'); return; }
    spinning = true;
    $('#spin', content).disabled = true;
    $('#slot-msg', content).textContent = '';
    content.querySelectorAll('.reel').forEach((el) => el.classList.add('spin'));
    timer = setInterval(() => showReels([0, 1, 2].map(() => icons[Math.floor(Math.random() * icons.length)])), 90);

    const minDelay = new Promise((r) => { setTimeout(r, 1000); });
    try {
      const [res] = await Promise.all([api.games.slotsSpin(bet), minDelay]);
      clearInterval(timer);
      showReels(res.reels);
      balance = res.balance;
      setBalanceText(content, balance);
      const msg = res.kind === 'jackpot' ? `🎉 Выигрыш! +${fmtNum(res.delta)}` : res.kind === 'push' ? 'Ставка возвращена' : `Не повезло: −${fmtNum(bet)}`;
      $('#slot-msg', content).className = `wmsg ${res.kind === 'jackpot' ? 'good' : res.kind === 'lose' ? 'bad' : ''}`;
      $('#slot-msg', content).textContent = msg;
      haptic(res.kind === 'jackpot' ? 'success' : res.kind === 'lose' ? 'error' : 'light');
    } catch (err) {
      clearInterval(timer);
      toast(err.message || 'Ошибка');
    }
    spinning = false;
    content.querySelectorAll('.reel').forEach((el) => el.classList.remove('spin'));
    if (balance < MIN_BET) draw(); else if ($('#spin', content)) $('#spin', content).disabled = false;
  }

  draw();
}
