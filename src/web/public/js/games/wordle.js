import { api } from '../api.js';
import { $, $$, esc } from '../util.js';
import { toast } from '../ui.js';
import { haptic } from '../tg.js';

/* Вордл: загадано слово из 5 букв, 6 попыток. Слово хранится на сервере (в зашифрованном токене),
   клиент видит только оценку каждой попытки. Заменяет виселицу из бота. */

const ROWS = 6;
const COLS = 5;
const KEY_ROWS = ['йцукенгшщзхъ', 'фывапролджэ', 'ячсмитьбю'];
const RANK = { absent: 1, present: 2, correct: 3 };

const loadStats = () => {
  try { return { played: 0, won: 0, streak: 0, best: 0, ...JSON.parse(localStorage.getItem('wordle_stats') || '{}') }; } catch (e) { return { played: 0, won: 0, streak: 0, best: 0 }; }
};
const saveStats = (s) => { try { localStorage.setItem('wordle_stats', JSON.stringify(s)); } catch (e) { /* без статистики */ } };

export function renderWordle(content, screen) {
  const game = { token: null, rows: [], current: '', keys: {}, done: false, solved: false, answer: null, busy: true, reveal: -1, error: '' };

  content.innerHTML = `
    <div class="game-wrap">
      <p class="note game-hint">Угадайте слово из 5 букв за 6 попыток. Зелёная буква - на своём месте, жёлтая - есть в слове, но стоит не здесь.</p>
      <div class="wordle-board" id="wb" aria-label="Игровое поле"></div>
      <div class="wmsg" id="wmsg" role="status" aria-live="polite"></div>
      <div class="wkbd" id="wk"></div>
      <div class="wstats" id="wstats"></div>
    </div>`;

  const board = $('#wb', content);
  const msg = $('#wmsg', content);

  const drawBoard = () => {
    let html = '';
    for (let r = 0; r < ROWS; r += 1) {
      const row = game.rows[r];
      const typing = r === game.rows.length && !game.done;
      let tiles = '';
      for (let c = 0; c < COLS; c += 1) {
        const letter = row ? row.word[c] : (typing ? game.current[c] : '');
        const mark = row ? row.marks[c] : '';
        const flip = row && r === game.reveal ? `flip" style="animation-delay:${c * 0.18}s` : '';
        tiles += `<div class="tile ${mark} ${letter ? 'filled' : ''} ${flip}">${esc((letter || '').toUpperCase())}</div>`;
      }
      html += `<div class="wrow" data-row="${r}">${tiles}</div>`;
    }
    board.innerHTML = html;
  };

  const drawKeys = () => {
    const rows = KEY_ROWS.map((letters, i) => {
      const keys = [...letters].map((l) => `<button class="key ${game.keys[l] || ''}" data-key="${l}">${l.toUpperCase()}</button>`).join('');
      if (i === 2) return `<div class="krow"><button class="key wide" data-key="enter" aria-label="Проверить">OK</button>${keys}<button class="key wide" data-key="back" aria-label="Стереть">⌫</button></div>`;
      return `<div class="krow">${keys}</div>`;
    });
    $('#wk', content).innerHTML = rows.join('');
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

  const showMsg = (html) => { msg.innerHTML = html; };

  const start = async () => {
    Object.assign(game, { token: null, rows: [], current: '', keys: {}, done: false, solved: false, answer: null, busy: true, reveal: -1, error: '' });
    showMsg('');
    drawBoard();
    drawKeys();
    try {
      const data = await api.games.wordleNew();
      game.token = data.token;
      game.busy = false;
    } catch (err) {
      showMsg(`<div class="banner err"><span>${esc(err.message || 'Не удалось начать игру')}</span></div><button class="btn small alt" id="w-retry">Повторить</button>`);
      $('#w-retry', content).onclick = start;
    }
  };

  const finish = () => {
    const s = loadStats();
    s.played += 1;
    if (game.solved) { s.won += 1; s.streak += 1; s.best = Math.max(s.best, s.streak); } else s.streak = 0;
    saveStats(s);
    drawStats();
    showMsg(`
      <div class="wresult ${game.solved ? 'win' : 'lose'}">
        <b>${game.solved ? `Верно! Угадали за ${game.rows.length} из ${ROWS}` : 'Не угадали'}</b>
        <span>Слово: <b>${esc((game.answer || '').toUpperCase())}</b></span>
      </div>
      <button class="btn" id="w-again">Новая игра</button>`);
    $('#w-again', content).onclick = start;
    haptic(game.solved ? 'success' : 'error');
  };

  const submit = async () => {
    if (game.busy || game.done) return;
    if (game.current.length < COLS) {
      toast(`Нужно слово из ${COLS} букв`, 1800);
      const row = $(`[data-row="${game.rows.length}"]`, board);
      row?.classList.remove('shake');
      void row?.offsetWidth;
      row?.classList.add('shake');
      haptic('warning');
      return;
    }
    game.busy = true;
    try {
      const res = await api.games.wordleGuess(game.token, game.current);
      const word = game.current;
      game.rows.push({ word, marks: res.marks });
      res.marks.forEach((mark, i) => {
        const letter = word[i];
        if (!game.keys[letter] || RANK[mark] > RANK[game.keys[letter]]) game.keys[letter] = mark;
      });
      game.reveal = game.rows.length - 1;
      game.current = '';
      game.token = res.token;
      game.done = res.done;
      game.solved = res.solved;
      game.answer = res.answer;
      drawBoard();
      // Цвета клавиатуры открываем после "переворота" плиток, чтобы не подсказывать раньше времени.
      setTimeout(() => { if (content.isConnected) { drawKeys(); if (game.done) finish(); } }, COLS * 180 + 250);
    } catch (err) {
      if (err.code === 'invalid_word') toast(err.message, 2200);
      else if (err.code === 'expired') { toast(err.message); start(); return; } else toast(err.message || 'Ошибка');
      haptic('warning');
    }
    game.busy = false;
  };

  const press = (key) => {
    if (game.done || game.busy) return;
    if (key === 'enter') { submit(); return; }
    if (key === 'back') { game.current = game.current.slice(0, -1); drawBoard(); return; }
    if (game.current.length < COLS) { game.current += key; drawBoard(); haptic('light'); }
  };

  content.addEventListener('click', (e) => {
    const key = e.target.closest('[data-key]');
    if (key) press(key.dataset.key);
  });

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
