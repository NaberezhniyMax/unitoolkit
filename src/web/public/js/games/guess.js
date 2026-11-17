import { $, esc } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';
import { confetti, playClass } from './fx.js';

/* Угадай число от 1 до 100 за 7 попыток. Считается в браузере. */

const MAX = 100;
const TRIES = 7;

export function renderGuess(content) {
  const game = { secret: 0, history: [], over: false };
  const rnd = () => 1 + Math.floor(Math.random() * MAX);

  content.innerHTML = `
    <div class="game-wrap">
      <p class="note game-hint">Я загадал число от 1 до ${MAX}. У вас ${TRIES} попыток - после каждой подскажу, больше или меньше.</p>
      <div class="guess-left" id="g-left"></div>
      <div class="guess-log" id="g-log" aria-live="polite"></div>
      <div class="row guess-form">
        <input id="g-input" type="number" inputmode="numeric" min="1" max="${MAX}" placeholder="Ваше число" autocomplete="off">
        <button class="btn" id="g-go" style="width:auto;flex:none;padding:0 22px">OK</button>
      </div>
      <button class="btn alt" id="g-new" hidden>Сыграть ещё</button>
    </div>`;

  const draw = () => {
    $('#g-left', content).textContent = game.over ? '' : `Осталось попыток: ${TRIES - game.history.length}`;
    $('#g-log', content).innerHTML = game.history.map((h) => `<div class="gline ${h.kind}"><b>${h.n}</b><span>${esc(h.text)}</span></div>`).join('');
    $('#g-input', content).disabled = game.over;
    $('#g-go', content).disabled = game.over;
    $('#g-new', content).hidden = !game.over;
  };

  const reset = () => {
    game.secret = rnd();
    game.history = [];
    game.over = false;
    $('#g-input', content).value = '';
    draw();
    $('#g-input', content).focus();
  };

  const guess = () => {
    const input = $('#g-input', content);
    const n = Number(input.value);
    if (!Number.isInteger(n) || n < 1 || n > MAX) { toast(`Введите целое число от 1 до ${MAX}`, 2000); haptic('warning'); return; }
    if (game.history.some((h) => h.n === n)) { toast('Это число уже было', 1800); return; }
    input.value = '';
    if (n === game.secret) {
      game.history.push({ n, kind: 'ok', text: `Верно! Угадали за ${game.history.length + 1}` });
      game.over = true;
      haptic('success');
      setTimeout(() => confetti($('.game-wrap', content), { count: 44 }), 80);
    } else {
      playClass($('#g-input', content), 'shake');
      game.history.push({ n, kind: 'miss', text: n < game.secret ? 'Загаданное число больше ↑' : 'Загаданное число меньше ↓' });
      if (game.history.length >= TRIES) {
        game.history.push({ n: game.secret, kind: 'lose', text: 'Попытки закончились - вот загаданное число' });
        game.over = true;
        haptic('error');
      }
    }
    draw();
  };

  $('#g-go', content).onclick = guess;
  $('#g-input', content).addEventListener('keydown', (e) => { if (e.key === 'Enter') guess(); });
  $('#g-new', content).onclick = reset;
  reset();
}
