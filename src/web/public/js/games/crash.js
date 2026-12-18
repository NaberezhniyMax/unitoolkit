import { api } from '../api.js';
import { $, esc, fmtNum } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';
import { MIN_BET, betPicker, balanceHtml, setBalanceText, noFunds, syncBalance } from './bet.js';
import { confetti, reducedMotion } from './fx.js';

/* Crash. Множитель растёт от 1.00x, раунд обрывается в скрытой точке - нужно успеть нажать «Забрать».
   Точку вылета и выплату считает сервер по своим часам; экран только рисует рост по тому же закону
   m(t) = e^(rate*t) и опрашивает состояние раунда. После раунда сервер раскрывает точку и соль:
   SHA-256(точка:соль) совпадает с обязательством, выданным до старта. */

const x2 = (x100) => (x100 / 100).toFixed(2);
const chipClass = (x100) => (x100 >= 1000 ? 'hi' : x100 >= 200 ? 'mid' : 'lo');

export async function renderCrash(content, screen) {
  const picker = betPicker(100);
  let autoValue = '';
  let balance = 0;
  let cfg = { rate: 0.12, maxX: 500, history: [] };
  let round = null; // идущий раунд: { id, bet, startAt, autoX100 }
  let offset = 0; // серверное время минус локальное
  let phase = 'idle'; // idle | countdown | running | over
  let result = null; // последний итог { status, crashX100, cashedX100, payout, delta }
  let raf = 0;
  let pollTimer = 0;
  let busy = false;
  let lastMilestone = 1;
  let alive = true;
  if (screen) screen.onClose = () => { alive = false; cancelAnimationFrame(raf); clearTimeout(pollTimer); };

  content.innerHTML = '<div class="center-box" style="min-height:40vh"><div class="spinner"></div></div>';

  const applyState = (data) => {
    balance = data.balance;
    syncBalance(balance);
    cfg = { rate: data.rate, maxX: data.maxX, history: data.history || [] };
    offset = data.serverNow - Date.now();
    round = data.round || null;
    if (round) phase = nowMs() < round.startAt ? 'countdown' : 'running';
    else if (data.last) { result = data.last; phase = 'over'; } else phase = 'idle';
  };
  const nowMs = () => Date.now() + offset;
  const multAt = (ms) => (ms <= 0 ? 1 : Math.floor(100 * Math.exp((cfg.rate * ms) / 1000) + 1e-9) / 100);

  try { applyState(await api.crash.state()); } catch (err) {
    content.innerHTML = `<div class="banner err"><span>${esc(err.message || 'Не удалось загрузить игру')}</span></div>`;
    return;
  }

  const shell = () => {
    content.innerHTML = `
      <div class="game-wrap crash">
        ${balanceHtml(balance)}
        <div class="crash-hist" id="cr-hist"></div>
        <div class="crash-stage" id="cr-stage">
          <canvas id="cr-canvas" aria-hidden="true"></canvas>
          <div class="crash-x" id="cr-x" role="status" aria-live="polite">1.00x</div>
          <div class="crash-sub" id="cr-sub"></div>
        </div>
        <div id="cr-controls"></div>
        <details class="paytable"><summary>Как это работает</summary>
          <p class="note">Ставка делается до старта. Множитель растёт, и в какой-то момент раунд обрывается - тогда ставка сгорает. Нажмите «Забрать» до вылета: выплата = ставка × множитель в этот момент. Можно задать авто-вывод - сервер заберёт выигрыш сам, даже если приложение закрыто. Точка вылета выбирается до старта; после раунда показывается её хеш и соль для проверки. Максимум - ×${cfg.maxX}.</p>
        </details>
      </div>`;
    paintHistory();
    paintControls();
    draw();
  };

  const paintHistory = () => {
    const el = $('#cr-hist', content);
    if (el) el.innerHTML = cfg.history.slice(0, 14).map((x) => `<span class="cr-chip ${chipClass(x)}">${x2(x)}x</span>`).join('') || '<span class="note">Пока нет раундов</span>';
  };

  const paintControls = () => {
    const el = $('#cr-controls', content);
    if (!el) return;
    if (phase === 'countdown' || phase === 'running') {
      el.innerHTML = `<button class="btn cr-cash" id="cr-cash" ${phase === 'countdown' ? 'disabled' : ''}>💰 Забрать <span id="cr-cash-val"></span></button>
        <p class="note" style="text-align:center">Ставка ${fmtNum(round.bet)}${round.autoX100 ? ` · авто-вывод на ${x2(round.autoX100)}x` : ''}</p>`;
      $('#cr-cash', content).onclick = cashOut;
      return;
    }
    const funds = balance >= MIN_BET;
    el.innerHTML = funds ? `
      ${picker.html()}
      <label class="field"><span class="lab"><span>Авто-вывод, x (необязательно)</span></span>
        <input id="cr-auto" type="number" inputmode="decimal" min="1.01" max="${cfg.maxX}" step="0.01" placeholder="например 2.00" value="${esc(autoValue)}"></label>
      <button class="btn" id="cr-start">🚀 ${phase === 'over' ? 'Ещё раунд' : 'Начать раунд'}</button>` : noFunds();
    if (funds) {
      picker.bind(content);
      $('#cr-auto', content).oninput = (e) => { autoValue = e.target.value; };
      $('#cr-start', content).onclick = startRound;
    }
  };

  /* ---- рисование ---- */
  const draw = () => {
    if (!alive) return;
    const canvas = $('#cr-canvas', content);
    const xEl = $('#cr-x', content);
    const sub = $('#cr-sub', content);
    if (!canvas || !xEl) return;
    const stage = canvas.parentElement;
    const dpr = window.devicePixelRatio || 1;
    const w = stage.clientWidth; const h = stage.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); canvas.style.width = `${w}px`; canvas.style.height = `${h}px`; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    let t = 0;
    let m = 1;
    let color = '#4ade80';
    if (phase === 'countdown') { t = 0; xEl.textContent = '1.00x'; sub.textContent = `Старт через ${Math.max(0, (round.startAt - nowMs()) / 1000).toFixed(1)} с`; }
    else if (phase === 'running') {
      t = nowMs() - round.startAt; m = multAt(t);
      xEl.textContent = `${m.toFixed(2)}x`;
      sub.textContent = '';
      const cashVal = $('#cr-cash-val', content);
      if (cashVal) cashVal.textContent = `+${fmtNum(Math.floor(round.bet * m))}`;
      if (Math.floor(m) > lastMilestone) { lastMilestone = Math.floor(m); haptic('light'); }
      color = m >= 5 ? '#fb923c' : '#4ade80';
    } else if (phase === 'over' && result) {
      const crashed = result.status === 'crashed';
      t = Math.log(result.crashX100 / 100) / cfg.rate * 1000; m = result.crashX100 / 100;
      if (!crashed) { t = Math.log(result.cashedX100 / 100) / cfg.rate * 1000; m = result.cashedX100 / 100; }
      xEl.textContent = `${m.toFixed(2)}x`;
      color = crashed ? '#ef4444' : '#22c55e';
      sub.innerHTML = crashed
        ? `💥 Улетел на <b>${x2(result.crashX100)}x</b>. Ставка сгорела (−${fmtNum(result.bet)})`
        : `✅ Забрали на <b>${x2(result.cashedX100)}x</b>: <b>+${fmtNum(result.payout - result.bet)}</b>${result.crashX100 ? ` · улетел бы на ${x2(result.crashX100)}x` : ''}`;
    } else { xEl.textContent = '1.00x'; sub.textContent = 'Сделайте ставку и начните раунд'; }
    xEl.dataset.state = phase === 'over' ? (result?.status === 'crashed' ? 'crashed' : 'cashed') : phase;

    // график: ось x - время (не короче 8 с), ось y - множитель (не ниже 2x)
    const pad = 14;
    const tMax = Math.max(8000, t * 1.1);
    const mMax = Math.max(2, m * 1.15);
    const px = (ms) => pad + (ms / tMax) * (w - pad * 2);
    const py = (mult) => h - pad - ((Math.log(mult) / Math.log(mMax)) * (h - pad * 2));
    ctx.strokeStyle = 'rgba(128,128,160,.25)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad, h - pad); ctx.lineTo(w - pad, h - pad); ctx.moveTo(pad, pad); ctx.lineTo(pad, h - pad); ctx.stroke();
    if (t > 0) {
      const steps = 70;
      ctx.beginPath();
      for (let i = 0; i <= steps; i += 1) {
        const tt = (t * i) / steps;
        const mm = Math.exp((cfg.rate * tt) / 1000);
        const x = px(tt); const y = py(Math.max(1, mm));
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.lineWidth = 3.5; ctx.lineJoin = 'round'; ctx.strokeStyle = color; ctx.stroke();
      ctx.lineTo(px(t), h - pad); ctx.lineTo(px(0), h - pad); ctx.closePath();
      const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, `${color}55`); g.addColorStop(1, `${color}05`);
      ctx.fillStyle = g; ctx.fill();
      ctx.font = '22px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(phase === 'over' && result?.status === 'crashed' ? '💥' : '🚀', px(t), py(Math.max(1, m)) - 4);
    }
  };

  const loop = () => {
    if (!alive) return;
    if (phase === 'countdown' && nowMs() >= round.startAt) { phase = 'running'; lastMilestone = 1; paintControls(); schedulePoll(250); }
    draw();
    if (phase === 'countdown' || phase === 'running') raf = requestAnimationFrame(loop);
  };

  /* ---- опрос сервера: нужен, чтобы узнать о вылете и об авто-выводе ---- */
  const schedulePoll = (ms) => { clearTimeout(pollTimer); pollTimer = setTimeout(poll, ms); };
  const poll = async () => {
    if (!alive || phase === 'idle' || phase === 'over') return;
    try {
      const data = await api.crash.state();
      if (!alive) return;
      if (data.round) { offset = data.serverNow - Date.now(); schedulePoll(350); return; }
      finish(data.last, data);
    } catch (err) { schedulePoll(1200); }
  };

  const finish = (res, data) => {
    cancelAnimationFrame(raf);
    clearTimeout(pollTimer);
    if (data) { balance = data.balance; cfg.history = data.history || cfg.history; }
    result = res; phase = 'over'; round = null;
    setBalanceText(content, balance);
    if (res?.status === 'cashed') { haptic('success'); confetti($('#cr-stage', content), { count: res.cashedX100 >= 300 ? 70 : 36 }); } else if (res) haptic('error');
    if (res?.status === 'crashed' && !reducedMotion()) { const st = $('#cr-stage', content); st.classList.remove('shake'); void st.offsetWidth; st.classList.add('shake'); }
    paintHistory(); paintControls(); draw();
  };

  const startRound = async () => {
    if (busy) return;
    const bet = picker.get();
    if (!Number.isInteger(bet) || bet < MIN_BET) return toast(`Минимальная ставка - ${MIN_BET}`);
    if (bet > balance) return toast('Недостаточно средств на балансе');
    busy = true;
    try {
      const data = await api.crash.start(bet, autoValue ? Number(autoValue) : null);
      applyState(data);
      result = null;
      setBalanceText(content, balance);
      lastMilestone = 1;
      paintControls();
      cancelAnimationFrame(raf);
      loop();
      schedulePoll(900);
    } catch (err) {
      toast(err.message || 'Не удалось начать раунд');
      if (err.code === 'active') { try { applyState(await api.crash.state()); paintControls(); loop(); schedulePoll(400); } catch (e) { /* нечего восстанавливать */ } }
    } finally { busy = false; }
  };

  const cashOut = async () => {
    if (busy || phase !== 'running') return;
    busy = true;
    const btn = $('#cr-cash', content);
    if (btn) btn.disabled = true;
    haptic('medium');
    try {
      const data = await api.crash.cashout(round.id);
      finish(data.result, data);
    } catch (err) {
      toast(err.message || 'Не удалось забрать');
      if (btn) btn.disabled = false;
      schedulePoll(200);
    } finally { busy = false; }
  };

  shell();
  if (phase === 'countdown' || phase === 'running') { loop(); schedulePoll(300); }
}
