import { api } from '../api.js';
import { $, $$, esc, fmtNum } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';
import { MIN_BET, betPicker, balanceHtml, setBalanceText, noFunds } from './bet.js';
import { confetti, floatText, reducedMotion } from './fx.js';

/* Слот-машина. Итог спина считает сервер (баланс общий с ботом), экран только крутит барабаны:
   каждый барабан - лента из случайных символов, которая замедляется и останавливается на выпавшем. */

const FALLBACK_ICONS = ['🍒', '🍋', '🍇', '🔔', '💎', '7️⃣'];

export async function renderSlots(content) {
  const picker = betPicker(100);
  let spinning = false;
  let balance = 0;
  let paytable = [];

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
  const rnd = () => icons[Math.floor(Math.random() * icons.length)];

  const draw = () => {
    const funds = balance >= MIN_BET;
    content.innerHTML = `
      <div class="game-wrap">
        ${balanceHtml(balance)}
        <div class="slot-machine" id="machine">
          <div class="reels" id="reels" aria-live="polite">${[0, 1, 2].map(() => `<div class="reel"><div class="strip"><i>${rnd()}</i></div></div>`).join('')}</div>
        </div>
        <div class="wmsg" id="slot-msg" role="status"></div>
        ${funds ? `${picker.html()}<button class="btn spin-btn" id="spin">🎰 Крутить</button>` : noFunds()}
        <details class="paytable"><summary>Таблица выплат</summary>
          <p class="note">Три одинаковых символа - ставка × множитель. Два одинаковых - ставка возвращается. Иначе ставка сгорает.</p>
          ${paytable.map((s) => `<div class="pay-row"><span>${s.icon}${s.icon}${s.icon}</span><b>×${s.payout}</b></div>`).join('')}
        </details>
      </div>`;
    if (funds) { picker.bind(content); $('#spin', content).onclick = spin; }
  };

  const animateReels = (finals) => Promise.all($$('.reel', content).map((reel, i) => new Promise((resolve) => {
    const strip = reel.querySelector('.strip');
    const h = reel.clientHeight;
    const current = strip.lastElementChild?.textContent || rnd();
    const seq = [current, ...Array.from({ length: 12 + i * 6 }, rnd), finals[i]];
    strip.style.transition = 'none';
    strip.style.transform = 'translateY(0)';
    strip.innerHTML = seq.map((icon) => `<i>${icon}</i>`).join('');
    reel.classList.add('rolling');
    void strip.offsetWidth; // зафиксировать стартовое положение
    const dur = reducedMotion() ? 0.2 : 1.2 + i * 0.5;
    strip.style.transition = `transform ${dur}s cubic-bezier(.2,.85,.25,1.04)`;
    strip.style.transform = `translateY(${-(seq.length - 1) * h}px)`;
    setTimeout(() => {
      reel.classList.remove('rolling');
      strip.style.transition = 'none';
      strip.style.transform = 'translateY(0)';
      strip.innerHTML = `<i>${finals[i]}</i>`;
      reel.classList.add('landed');
      setTimeout(() => reel.classList.remove('landed'), 450);
      haptic('light');
      resolve();
    }, dur * 1000 + 40);
  })));

  async function spin() {
    if (spinning) return;
    const bet = picker.get();
    if (!Number.isInteger(bet) || bet < MIN_BET) { toast(`Минимальная ставка - ${MIN_BET}`); return; }
    if (bet > balance) { toast('Недостаточно средств на балансе'); haptic('warning'); return; }
    spinning = true;
    $('#spin', content).disabled = true;
    $('#slot-msg', content).textContent = '';
    $('#machine', content).classList.remove('win');

    let res;
    try {
      res = await api.games.slotsSpin(bet);
    } catch (err) {
      toast(err.message || 'Ошибка');
      spinning = false;
      $('#spin', content).disabled = false;
      return;
    }
    await animateReels(res.reels);
    if (!content.isConnected) return;

    balance = res.balance;
    setBalanceText(content, balance);
    const msg = $('#slot-msg', content);
    msg.className = `wmsg ${res.kind === 'jackpot' ? 'good' : res.kind === 'lose' ? 'bad' : ''}`;
    msg.textContent = res.kind === 'jackpot' ? `🎉 Выигрыш! +${fmtNum(res.delta)}` : res.kind === 'push' ? 'Ставка возвращена' : `Не повезло: −${fmtNum(bet)}`;
    const machine = $('#machine', content);
    if (res.kind === 'jackpot') {
      machine.classList.add('win');
      confetti(machine, { count: res.delta >= bet * 9 ? 90 : 46 });
      floatText(machine, `+${fmtNum(res.delta)}`, 'good');
      haptic('success');
    } else if (res.kind === 'lose') {
      floatText(machine, `−${fmtNum(bet)}`, 'bad');
      haptic('error');
    }
    spinning = false;
    if (balance < MIN_BET) draw(); else if ($('#spin', content)) $('#spin', content).disabled = false;
  }

  draw();
}
