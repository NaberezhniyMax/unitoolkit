import { $, ic } from './util.js';
import { deepLink } from './links.js';

/* Игры: пока заглушка. Для браузерных игр нужен отдельный игровой бэкенд (см. ниже в документации). */
export function renderGames() {
  $('#main').innerHTML = `
    <h2>Игры</h2>
    <div class="center-box">
      <div class="soon" aria-hidden="true">🎮</div>
      <h3>В разработке</h3>
      <p>Игры скоро появятся прямо в приложении. А пока все игры доступны в чате с ботом.</p>
      <button class="btn" id="games-bot" style="max-width:320px">${ic('bot')} Играть в боте</button>
    </div>`;
  $('#games-bot').onclick = () => deepLink('');
}
