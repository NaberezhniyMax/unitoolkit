import { api } from '../api.js';
import { $, esc } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';

/* "Города": называйте город на последнюю букву предыдущего. Словарь - тот же, что в боте. */

export function renderCities(content) {
  const game = { history: [], used: [], letter: null, over: false, busy: false, error: '' };

  content.innerHTML = `
    <div class="game-wrap cities">
      <p class="note game-hint">Назовите город на последнюю букву предыдущего (ь, ъ, ы пропускаются). Повторять города нельзя.</p>
      <div class="chat-log" id="c-log" aria-live="polite"></div>
      <div class="c-prompt" id="c-prompt"></div>
      <div class="row guess-form" id="c-form">
        <input id="c-input" type="text" autocomplete="off" autocapitalize="words" spellcheck="false" maxlength="40" placeholder="Город">
        <button class="btn" id="c-go" style="width:auto;flex:none;padding:0 22px">OK</button>
      </div>
      <div class="row">
        <button class="btn small ghost" id="c-hint">💡 Подсказка</button>
        <button class="btn small ghost" id="c-new">Заново</button>
      </div>
    </div>`;

  const draw = () => {
    $('#c-log', content).innerHTML = game.history.length
      ? game.history.map((m) => `<div class="bubble ${m.who}">${esc(m.city)}</div>`).join('')
      : '<div class="note" style="text-align:center">Пока ходов нет.</div>';
    const log = $('#c-log', content);
    log.scrollTop = log.scrollHeight;
    $('#c-prompt', content).innerHTML = game.over
      ? `<div class="wresult win"><b>${esc(game.error)}</b></div>`
      : `<span>${game.letter ? `Город на букву «<b>${esc(game.letter)}</b>»` : 'Назовите любой город, чтобы начать'}</span>${game.error ? `<span class="c-error">${esc(game.error)}</span>` : ''}`;
    $('#c-form', content).hidden = game.over;
    $('#c-hint', content).hidden = game.over;
  };

  const reset = () => {
    Object.assign(game, { history: [], used: [], letter: null, over: false, busy: false, error: '' });
    $('#c-input', content).value = '';
    draw();
  };

  const send = async () => {
    if (game.busy || game.over) return;
    const input = $('#c-input', content);
    const city = input.value.trim();
    if (!city) return;
    game.busy = true;
    try {
      const res = await api.games.citiesMove(city, game.letter, game.used);
      if (!res.ok) { game.error = res.reason; haptic('warning'); } else {
        game.error = '';
        input.value = '';
        game.history.push({ who: 'me', city: res.city });
        game.used.push(res.city);
        if (!res.bot) {
          game.over = true;
          game.error = `Сдаюсь! Не знаю город на букву «${res.botLetter}». Вы выиграли 🎉`;
          haptic('success');
        } else {
          game.history.push({ who: 'bot', city: res.bot });
          game.used.push(res.bot);
          game.letter = res.nextLetter;
        }
      }
    } catch (err) {
      toast(err.message || 'Ошибка');
    }
    game.busy = false;
    draw();
    if (!game.over) input.focus();
  };

  $('#c-go', content).onclick = send;
  $('#c-input', content).addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
  $('#c-new', content).onclick = reset;
  $('#c-hint', content).onclick = async () => {
    try {
      const res = await api.games.citiesHint(game.letter, game.used);
      toast(res.hint ? `Подсказка: ${res.hint}` : 'Подсказок нет', 4000);
    } catch (err) { toast(err.message || 'Ошибка'); }
  };
  draw();
}
