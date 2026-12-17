import { api } from './api.js';
import { state } from './state.js';
import { $, $$, esc, fmtNum } from './util.js';
import { pushScreen, navigate } from './ui.js';
import { renderWordle } from './games/wordle.js';
import { renderTicTacToe } from './games/tictactoe.js';
import { renderBattleship } from './games/battleship.js';
import { renderGuess } from './games/guess.js';
import { renderSlots } from './games/slots.js';
import { renderRoulette } from './games/roulette.js';
import { renderDurakMenu } from './games/durak.js';
import { renderBlackjack } from './games/blackjack.js';
import { renderTod } from './games/tod.js';
import { renderCities } from './games/cities.js';
import { renderGame2048 } from './games/game2048.js';
import { renderTetris } from './games/tetris.js';
import { renderCrash } from './games/crash.js';
import { renderPoker } from './games/poker.js';
import { renderCheckers } from './games/checkers.js';

/* Раздел «Игры»: браузерные игры прямо в приложении. Вордл заменяет виселицу из бота.
   Казино-игры (слоты, блэкджек) используют общий с ботом баланс. */

const GROUPS = [
  {
    title: 'Слова и логика',
    games: [
      { id: 'wordle', icon: '🔤', title: 'Вордл', desc: 'Угадайте слово из 5 букв за 6 попыток', render: renderWordle },
      { id: 'cities', icon: '🏙', title: 'Города', desc: 'Назовите город на последнюю букву', render: renderCities },
      { id: 'guess', icon: '🔢', title: 'Угадай число', desc: 'От 1 до 100 за 7 попыток', render: renderGuess },
      { id: 'ttt', icon: '❌', title: 'Крестики-нолики', desc: 'Против бота или друга по ссылке', render: renderTicTacToe },
    ],
  },
  {
    title: 'Аркады',
    games: [
      { id: 'g2048', icon: '🟧', title: '2048', desc: 'Сливайте плитки свайпами, цель - 2048', render: renderGame2048 },
      { id: 'tetris', icon: '🧱', title: 'Тетрис', desc: 'Классика и режим «Пазл» на поле 10×10', render: renderTetris },
    ],
  },
  {
    title: 'Лудка · скорее депать',
    games: [
      { id: 'blackjack', icon: '🃏', title: 'Блэкджек', desc: 'Против дилера, выплата 3:2', render: renderBlackjack },
      { id: 'roulette', icon: '🎡', title: 'Рулетка', desc: 'Классика, ставки на числа и цвета до ×35', render: renderRoulette },
      { id: 'slots', icon: '🎰', title: 'Слот-машина', desc: 'Слоты до Х50! Быстрее депать!', render: renderSlots },
      { id: 'poker', icon: '♠️', title: 'Покер', desc: 'Texas Hold\'em: с ботами или с друзьями', render: renderPoker },
      { id: 'crash', icon: '🚀', title: 'Crash', desc: 'Множитель растёт - успейте забрать до вылета', render: renderCrash },
    ],
  },
  {
    title: 'Для компании',
    games: [
      { id: 'ck', icon: '⚪', title: 'Шашки', desc: 'Русские шашки: с ботом трёх уровней или с другом', render: renderCheckers },
      { id: 'bs', icon: '⚓', title: 'Морской бой', desc: 'С ботом или с другом по ссылке', render: renderBattleship },
      { id: 'durak', icon: '🃏', title: 'Дурак подкидной', desc: 'С друзьями по ссылке или с ботами', render: renderDurakMenu },
      { id: 'tod', icon: '🎭', title: 'Правда или действие', desc: 'Вопросы и задания для друзей', render: renderTod },
    ],
  },
];

const ALL = GROUPS.flatMap((g) => g.games);

export function openGame(id) {
  const game = ALL.find((g) => g.id === id);
  if (!game) return;
  navigate(() => pushScreen(game.title, (content, screen) => game.render(content, screen)));
}

export function renderGames() {
  $('#main').innerHTML = `
    <h2>Игры</h2>
    <div class="bal-bar"><span>💰 Баланс</span><b id="games-balance">${fmtNum(state.me?.balance)}</b></div>
    ${GROUPS.map((group) => `
      <h2>${esc(group.title)}</h2>
      <div class="list games-list">
        ${group.games.map((g, i) => `
          <button class="li" data-game="${g.id}" style="--i:${i}">
            <span class="gico" aria-hidden="true">${g.icon}</span>
            <span class="gr"><b>${esc(g.title)}</b><small>${esc(g.desc)}</small></span>
            <svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
          </button>`).join('')}
      </div>`).join('')}`;

  $$('[data-game]', $('#main')).forEach((b) => { b.onclick = () => openGame(b.dataset.game); });

  // Игры, выключенные администратором, прячем (сервер всё равно откажет).
  api.games.flags().then(({ disabled }) => {
    (disabled || []).forEach((id) => $(`[data-game="${id === 'checkers' ? 'ck' : id}"]`, $('#main'))?.remove());
    $$('.games-list', $('#main')).forEach((list) => { if (!list.children.length) { list.previousElementSibling?.remove(); list.remove(); } });
  }).catch(() => { /* список остаётся полным */ });

  // Баланс мог измениться (начисления, игры в боте) - тихо обновляем.
  api.games.wallet().then((w) => {
    if (state.me) state.me.balance = w.balance;
    const el = $('#games-balance');
    if (el) el.textContent = fmtNum(w.balance);
  }).catch(() => { /* остаёмся на прежнем значении */ });
}
