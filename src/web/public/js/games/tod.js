import { api } from '../api.js';
import { $, esc } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';

/* "Правда или действие": вопросы и задания берутся из тех же списков, что и в боте (Admin Panel -> Контент). */

export function renderTod(content) {
  content.innerHTML = `
    <div class="game-wrap">
      <p class="note game-hint">Выберите режим - или доверьтесь случаю. Для компании: читайте вопрос вслух.</p>
      <div class="row">
        <button class="btn alt" data-mode="truth">🙈 Правда</button>
        <button class="btn alt" data-mode="dare">🔥 Действие</button>
      </div>
      <button class="btn ghost" data-mode="random">🎲 Наугад</button>
      <div class="tod-card" id="tod-card" hidden></div>
    </div>`;

  let busy = false;
  const card = $('#tod-card', content);

  content.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b || busy) return;
    busy = true;
    try {
      const res = await api.games.tod(b.dataset.mode === 'random' ? '' : b.dataset.mode);
      card.hidden = false;
      card.className = `tod-card ${res.mode}`;
      card.innerHTML = `<span class="tod-kind">${res.mode === 'truth' ? '🙈 Правда' : '🔥 Действие'}</span><p>${esc(res.text)}</p>`;
      card.style.animation = 'none';
      void card.offsetWidth;
      card.style.animation = '';
      haptic('light');
    } catch (err) {
      toast(err.message || 'Не удалось получить вопрос');
    }
    busy = false;
  });
}
