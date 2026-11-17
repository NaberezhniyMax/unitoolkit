import { api } from '../api.js';
import { $, $$, esc } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';
import { confetti } from './fx.js';

/* Вордл: загадано слово из 5 букв, 6 попыток. Слово хранится на сервере (в зашифрованном токене),
   клиент видит только оценку каждой попытки. Подсказки: сначала область слова, затем отдельные буквы.
   Поле строится один раз, дальше обновляются только изменившиеся клетки - поэтому анимации не повторяются. */

const ROWS = 6;
const COLS = 5;
const KEY_ROWS = ['йцукенгшщзхъ', 'фывапролджэ', 'ячсмитьбю'];
const RANK = { absent: 1, present: 2, correct: 3 };

const loadStats = () => {
  try { return { played: 0, won: 0, streak: 0, best: 0, ...JSON.parse(localStorage.getItem('wordle_stats') || '{}') }; } catch (e) { return { played: 0, won: 0, streak: 0, best: 0 }; }
};
const saveStats = (s) => { try { localStorage.setItem('wordle_stats', JSON.stringify(s)); } catch (e) { /* без статистики */ } };

export function renderWordle(content, screen) {
  const game = { token: null, rowIdx: 0, current: '', keys: {}, done: false, solved: false, answer: null, busy: true, hints: [], hintsLeft: 0, letterHints: {} };
  let tiles = []; // tiles[row][col] - DOM-элементы

  content.innerHTML = `
    <div class="game-wrap">
      <p class="note game-hint">Угадайте слово из 5 букв за 6 попыток. Зелёная буква - на своём месте, жёлтая - есть в слове, но стоит не здесь.</p>
      <div class="whints" id="whints" aria-live="polite"></div>
      <div class="wordle-board" id="wb" aria-label="Игровое поле"></div>
      <div class="wmsg" id="wmsg" role="status" aria-live="polite"></div>
      <div class="wtools"><button class="btn small ghost" id="w-hint" type="button">💡 Подсказка</button></div>
      <div class="wkbd" id="wk"></div>
      <div class="wstats" id="wstats"></div>
    </div>`;

  const board = $('#wb', content);
  const msg = $('#wmsg', content);
  const hintBtn = $('#w-hint', content);

  const buildBoard = () => {
    board.innerHTML = Array.from({ length: ROWS }, (_, r) => `<div class="wrow" data-row="${r}">${'<div class="tile"></div>'.repeat(COLS)}</div>`).join('');
    tiles = $$('.wrow', board).map((row) => [...row.children]);
  };

  /** Показывает набираемое слово и буквы-подсказки в текущей строке (остальные строки не трогаем). */
  const syncTyping = (popIndex = -1) => {
    if (game.done) return;
    const row = tiles[game.rowIdx];
    if (!row) return;
    row.forEach((tile, c) => {
      const letter = game.current[c];
      const ghost = game.letterHints[c];
      tile.textContent = (letter || ghost || '').toUpperCase();
      tile.classList.toggle('filled', Boolean(letter));
      tile.classList.toggle('ghost', !letter && Boolean(ghost));
      if (c === popIndex) {
        tile.classList.remove('pop');
        void tile.offsetWidth;
        tile.classList.add('pop');
      }
    });
  };

  const drawKeys = () => {
    $('#wk', content).innerHTML = KEY_ROWS.map((letters, i) => {
      const keys = [...letters].map((l) => `<button class="key ${game.keys[l] || ''}" data-key="${l}" type="button">${l.toUpperCase()}</button>`).join('');
      if (i === 2) return `<div class="krow"><button class="key wide" data-key="enter" type="button" aria-label="Проверить">OK</button>${keys}<button class="key wide" data-key="back" type="button" aria-label="Стереть">⌫</button></div>`;
      return `<div class="krow">${keys}</div>`;
    }).join('');
  };

  const drawStats = () => {
    const s = loadStats();
    const pct = s.played ? Math.round((s.won / s.played) * 100) : 0;
    $('#wstats', content).innerHTML = `
      <div><b>${s.played}</b><small>Игр</small></div>
      <div><b>${pct}%</b><small>Побед</small></div>
      <div><b>${s.streak}</b><small>Серия</small></div>
      <div><b>${s.best}</b><small>Рекорд</small></div>`;
  };

  const drawHints = () => {
    $('#whints', content).innerHTML = game.hints.map((h) => `<span class="whint">${h.kind === 'category' ? `Область: <b>${esc(h.text)}</b>` : `Буква ${h.pos + 1}: <b>${esc(h.letter.toUpperCase())}</b>`}</span>`).join('');
    hintBtn.hidden = game.done;
    hintBtn.disabled = game.busy || game.hintsLeft <= 0;
    hintBtn.textContent = game.hintsLeft > 0 ? `💡 Подсказка (${game.hintsLeft})` : '💡 Подсказок нет';
  };

  const showMsg = (html) => { msg.innerHTML = html; };

  const start = async () => {
    Object.assign(game, { token: null, rowIdx: 0, current: '', keys: {}, done: false, solved: false, answer: null, busy: true, hints: [], hintsLeft: 0, letterHints: {} });
    showMsg('');
    buildBoard();
    drawKeys();
    drawHints();
    try {
      const data = await api.games.wordleNew();
      game.token = data.token;
      game.hintsLeft = data.hints ?? 0;
      game.busy = false;
      drawHints();
    } catch (err) {
      showMsg(`<div class="banner err"><span>${esc(err.message || 'Не удалось начать игру')}</span></div><button class="btn small alt" id="w-retry">Повторить</button>`);
      $('#w-retry', content).onclick = start;
    }
  };

  const finish = (category) => {
    const s = loadStats();
    s.played += 1;
    if (game.solved) { s.won += 1; s.streak += 1; s.best = Math.max(s.best, s.streak); } else s.streak = 0;
    saveStats(s);
    drawStats();
    drawHints();
    showMsg(`
      <div class="wresult ${game.solved ? 'win' : 'lose'}">
        <b>${game.solved ? `Верно! Угадали за ${game.rowIdx} из ${ROWS}` : 'Не угадали'}</b>
        <span>Слово: <b>${esc((game.answer || '').toUpperCase())}</b>${category ? ` · ${esc(category)}` : ''}</span>
      </div>
      <button class="btn" id="w-again" type="button">Новая игра</button>`);
    $('#w-again', content).onclick = start;
    haptic(game.solved ? 'success' : 'error');
    if (game.solved) {
      tiles[game.rowIdx - 1]?.forEach((t) => t.classList.add('dance'));
      confetti($('.game-wrap', content), { count: 50 });
    }
  };

  /** "Переворачивает" строку с результатом: анимация проигрывается один раз и больше не повторяется. */
  const revealRow = (rowIdx, word, marks) => {
    tiles[rowIdx].forEach((tile, c) => {
      tile.textContent = word[c].toUpperCase();
      tile.classList.remove('ghost', 'pop');
      tile.classList.add('filled', marks[c]);
      tile.style.animationDelay = `${c * 0.18}s`;
      tile.classList.add('flip');
      tile.addEventListener('animationend', () => { tile.classList.remove('flip'); tile.style.animationDelay = ''; }, { once: true });
    });
  };

  const submit = async () => {
    if (game.busy || game.done) return;
    if (game.current.length < COLS) {
      toast(`Нужно слово из ${COLS} букв`, 1800);
      const row = $(`[data-row="${game.rowIdx}"]`, board);
      row?.classList.remove('shake');
      void row?.offsetWidth;
      row?.classList.add('shake');
      haptic('warning');
      return;
    }
    game.busy = true;
    hintBtn.disabled = true;
    try {
      const word = game.current;
      const res = await api.games.wordleGuess(game.token, word);
      const rowIdx = game.rowIdx;
      revealRow(rowIdx, word, res.marks);
      res.marks.forEach((mark, i) => {
        const letter = word[i];
        if (!game.keys[letter] || RANK[mark] > RANK[game.keys[letter]]) game.keys[letter] = mark;
      });
      game.rowIdx += 1;
      game.current = '';
      game.token = res.token;
      game.done = res.done;
      game.solved = res.solved;
      game.answer = res.answer;
      // Строку уже можно набирать, пока предыдущая переворачивается: её клетки больше не перерисовываются.
      if (!game.done) syncTyping();
      // Цвета клавиатуры открываем после "переворота", чтобы не подсказывать раньше времени.
      setTimeout(() => { if (content.isConnected) { drawKeys(); if (game.done) finish(res.category); } }, COLS * 180 + 250);
    } catch (err) {
      if (err.code === 'invalid_word') toast(err.message, 2200);
      else if (err.code === 'expired') { toast(err.message); start(); return; } else toast(err.message || 'Ошибка');
      haptic('warning');
    }
    game.busy = false;
    drawHints();
  };

  const useHint = async () => {
    if (game.busy || game.done || game.hintsLeft <= 0) return;
    game.busy = true;
    drawHints();
    try {
      const res = await api.games.wordleHint(game.token);
      game.token = res.token;
      game.hintsLeft = res.left;
      game.hints.push(res.hint);
      if (res.hint.kind === 'letter') game.letterHints[res.hint.pos] = res.hint.letter;
      syncTyping();
      haptic('light');
    } catch (err) {
      if (err.code === 'expired') { toast(err.message); start(); return; }
      toast(err.message || 'Не удалось получить подсказку');
    }
    game.busy = false;
    drawHints();
  };

  const press = (key) => {
    if (game.done || game.busy) return;
    if (key === 'enter') { submit(); return; }
    if (key === 'back') { game.current = game.current.slice(0, -1); syncTyping(); return; }
    if (game.current.length < COLS) { game.current += key; syncTyping(game.current.length - 1); haptic('light'); }
  };

  content.addEventListener('click', (e) => {
    const key = e.target.closest('[data-key]');
    if (key) press(key.dataset.key);
  });
  hintBtn.onclick = useHint;

  const onKeyDown = (e) => {
    if (!content.isConnected || e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (e.key === 'Enter') { e.preventDefault(); press('enter'); } else if (e.key === 'Backspace') press('back');
    else if (/^[а-яё]$/i.test(e.key)) press(e.key.toLowerCase().replace('ё', 'е'));
  };
  document.addEventListener('keydown', onKeyDown);
  screen.onClose = () => document.removeEventListener('keydown', onKeyDown);

  drawStats();
  start();
}
