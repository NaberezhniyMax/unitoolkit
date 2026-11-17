import { $, esc, ic } from './util.js';
import { state } from './state.js';
import { tg, inTelegram, theme as tgTheme, haptic } from './tg.js';

/* Оболочка приложения: темы, нижняя навигация, стек экранов, тосты, нижние листы, главная кнопка. */

const renderers = { home: null, tools: null, games: null, profile: null };
export const registerRenderers = (map) => Object.assign(renderers, map);

const prefersReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function navigate(fn) {
  if (document.startViewTransition && !prefersReduced()) {
    try { document.startViewTransition(fn); return; } catch (err) { /* без анимации */ }
  }
  fn();
}

/* ------------------------------------------------------------------ тема */

export function applyTheme() {
  const stored = localStorage.getItem('theme');
  let value;
  if (stored === 'light') value = 'light';
  else if (stored === 'auto') value = tgTheme();
  else value = 'dark';
  document.documentElement.setAttribute('data-theme', value);
  if (inTelegram) {
    try {
      const color = value === 'light' ? '#F2F5FA' : '#0D1728';
      tg.setHeaderColor?.(color);
      tg.setBackgroundColor?.(color);
    } catch (err) { /* старые клиенты */ }
  }
}

/* ------------------------------------------------------------------ тосты и листы */

let toastTimer;
export function toast(message, ms = 3500) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = 'toastIn .35s cubic-bezier(0.34,1.56,0.64,1)';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

export function openSheet(html) {
  const sheet = $('#sheet');
  $('#sheet-pan').innerHTML = html;
  sheet.hidden = false;
  void sheet.offsetWidth;
  sheet.classList.add('on');
  const first = $('#sheet-pan button, #sheet-pan input, #sheet-pan textarea');
  if (first) setTimeout(() => first.focus(), 150);
}

let pendingConfirm = null;

export function closeSheet() {
  if (pendingConfirm) { const resolve = pendingConfirm; pendingConfirm = null; resolve(false); } // закрыли без выбора = отмена
  const sheet = $('#sheet');
  sheet.classList.remove('on');
  setTimeout(() => { sheet.hidden = true; }, 400);
}

/** Диалог подтверждения в нижнем листе. Возвращает Promise<boolean>. */
export function confirmSheet({ title, text, confirmLabel = 'Подтвердить', danger = false }) {
  return new Promise((resolve) => {
    openSheet(`
      <h3>${esc(title)}</h3>
      ${text ? `<p>${esc(text)}</p>` : ''}
      <button class="btn ${danger ? 'danger' : ''}" id="confirm-yes">${esc(confirmLabel)}</button>
      <button class="btn alt" id="confirm-no">Отмена</button>
    `);
    pendingConfirm = resolve;
    $('#confirm-yes').onclick = () => { pendingConfirm = null; closeSheet(); resolve(true); };
    $('#confirm-no').onclick = () => closeSheet();
  });
}

/* ------------------------------------------------------------------ главная кнопка */

let mainHandler = null;

export function setMain(text, handler, { disabled = false } = {}) {
  const footer = $('#screen-footer');

  if (inTelegram) {
    const button = tg.MainButton;
    if (mainHandler) button.offClick(mainHandler);
    mainHandler = null;
    if (text) {
      mainHandler = () => handler && handler();
      button.setParams({ text, is_visible: true, is_active: !disabled, color: '#2589F4', text_color: '#ffffff' });
      button.onClick(mainHandler);
    } else {
      button.hide();
    }
    footer.hidden = true;
    return;
  }

  if (state.stack.length && text) {
    footer.hidden = false;
    footer.innerHTML = `<button class="btn" id="main-btn" ${disabled ? 'disabled' : ''}>${esc(text)}</button>`;
    $('#main-btn').onclick = () => handler && handler();
  } else {
    footer.hidden = true;
    footer.innerHTML = '';
  }
}

/* ------------------------------------------------------------------ вкладки и экраны */

const TABS = [['home', 'home', 'Главная'], ['tools', 'tools', 'Инструменты'], ['games', 'game', 'Игры'], ['profile', 'profile', 'Профиль']];

/** Переключает нижнюю вкладку (закрывая открытые экраны) - то же, что нажатие в навигации. */
export function goTab(next) {
  if (next === state.tab && !state.stack.length) return;
  navigate(() => {
    if (state.stack.length) closeAllScreens();
    state.tab = next;
    renderNav(true);
    renderMain();
  });
}

export function renderNav(animateIcon = false) {
  $('#nav').innerHTML = TABS.map(([id, icon, label]) => `<button data-tab="${id}" aria-current="${state.tab === id}">${ic(icon)}${label}</button>`).join('');
  $('#nav').querySelectorAll('[data-tab]').forEach((button) => {
    button.onclick = () => goTab(button.dataset.tab);
  });
  if (animateIcon) {
    const icon = $(`#nav [data-tab="${state.tab}"] svg`);
    if (icon) {
      icon.style.animation = 'none';
      void icon.offsetWidth;
      icon.style.animation = 'navBounce .5s cubic-bezier(0.34,1.56,0.64,1)';
    }
  }
}

export function renderMain() {
  const render = renderers[state.tab];
  if (render) render();
  $('#main').scrollTop = 0;
}

/** Перерисовывает текущую вкладку, не сбрасывая прокрутку. */
export function refreshMain() {
  const main = $('#main');
  const top = main.scrollTop;
  const render = renderers[state.tab];
  if (render) render();
  main.scrollTop = top;
}

export function pushScreen(title, render, kind = null) {
  const screen = { title, render, kind, onClose: null };
  state.stack.push(screen);
  updateScreen();
  return screen;
}

function runClose(screen) {
  try { screen?.onClose?.(); } catch (err) { /* очистка не должна ломать навигацию */ }
}

export function popScreen() {
  runClose(state.stack.pop());
  updateScreen();
}

export function closeAllScreens() {
  while (state.stack.length) runClose(state.stack.pop());
  updateScreen();
}

export function setTitle(title) {
  const top = state.stack[state.stack.length - 1];
  if (top) top.title = title;
  $('#screen-title').textContent = title;
}

export function updateScreen() {
  const el = $('#screen');
  if (!state.stack.length) {
    el.classList.remove('on');
    el.inert = true;
    setMain('', null);
    if (inTelegram) tg.BackButton.hide();
    return;
  }
  const top = state.stack[state.stack.length - 1];
  el.classList.add('on');
  el.inert = false;
  $('#screen-title').textContent = top.title;
  setMain('', null); // экран сам решит, нужна ли ему главная кнопка
  const content = $('#screen-content');
  content.innerHTML = '';
  top.render(content, top);
  content.scrollTop = 0;
  if (inTelegram) tg.BackButton.show();
}

/** Перерисовывает верхний экран с сохранением прокрутки (для обновления статусов задач и т.п.). */
export function refreshTop() {
  const top = state.stack[state.stack.length - 1];
  if (!top) return;
  const content = $('#screen-content');
  const scroll = content.scrollTop;
  runClose(top);
  top.onClose = null;
  content.innerHTML = '';
  top.render(content, top);
  content.scrollTop = scroll;
}

export function topScreenIs(title) {
  return state.stack.length > 0 && state.stack[state.stack.length - 1].title === title;
}

/**
 * Свайп назад как в iOS: тянем экран от левого края вправо, он едет за пальцем,
 * а главная под ним "выезжает" из-за него. Отпустили далеко или быстро - возвращаемся назад.
 */
function initSwipeBack() {
  const el = $('#screen');
  const main = $('#main');
  const EDGE = 28;
  let drag = null;

  const sheetOpen = () => { const sheet = $('#sheet'); return sheet && !sheet.hidden; };
  const progressOf = (dx) => Math.min(1, Math.max(0, dx / window.innerWidth));

  const paint = (dx) => {
    const p = progressOf(dx);
    el.style.transform = `translateX(${dx}px)`;
    main.style.transform = `translateX(${(-28 * (1 - p)).toFixed(2)}%)`;
    main.style.opacity = String(0.55 + 0.45 * p);
  };

  const resetInline = () => {
    el.style.transition = '';
    el.style.transform = '';
    main.style.transition = '';
    main.style.transform = '';
    main.style.opacity = '';
  };

  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || !state.stack.length || sheetOpen()) return;
    const t = e.touches[0];
    if (t.clientX > EDGE) return;
    drag = { x: t.clientX, y: t.clientY, dx: 0, active: false, lastX: t.clientX, lastT: performance.now(), v: 0 };
  }, { passive: true });

  el.addEventListener('touchmove', (e) => {
    if (!drag) return;
    const t = e.touches[0];
    const dx = t.clientX - drag.x;
    const dy = t.clientY - drag.y;
    if (!drag.active) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; } // это вертикальная прокрутка
      if (dx < 8) return;
      drag.active = true;
      el.style.transition = 'none';
      main.style.transition = 'none';
    }
    e.preventDefault(); // не даём странице прокручиваться и не запускаем системный жест
    const now = performance.now();
    drag.v = (t.clientX - drag.lastX) / Math.max(1, now - drag.lastT);
    drag.lastX = t.clientX;
    drag.lastT = now;
    drag.dx = Math.max(0, dx);
    paint(drag.dx);
  }, { passive: false });

  const finish = () => {
    if (!drag) return;
    const { active, dx, v } = drag;
    drag = null;
    if (!active) return;
    const width = window.innerWidth;
    const commit = dx > width * 0.35 || (v > 0.45 && dx > 40);
    el.style.transition = 'transform 0.28s cubic-bezier(0.32,0.72,0,1)';
    main.style.transition = 'transform 0.28s cubic-bezier(0.32,0.72,0,1), opacity 0.28s';

    if (!commit) {
      requestAnimationFrame(() => { el.style.transform = 'translateX(0)'; main.style.transform = 'translateX(-28%)'; main.style.opacity = '0.55'; });
      setTimeout(resetInline, 300);
      return;
    }
    haptic('light');
    requestAnimationFrame(() => { el.style.transform = `translateX(${width}px)`; main.style.transform = 'translateX(0)'; main.style.opacity = '1'; });
    setTimeout(() => {
      const deeper = state.stack.length > 1;
      el.style.transition = 'none';
      el.style.transform = '';
      main.style.transition = 'none';
      main.style.transform = '';
      main.style.opacity = '';
      popScreen();
      if (deeper) {
        // под закрытым экраном - предыдущий: показываем его лёгким "въездом" слева
        el.style.transform = 'translateX(-22%)';
        void el.offsetWidth;
        el.style.transition = 'transform 0.25s cubic-bezier(0.32,0.72,0,1)';
        el.style.transform = '';
        setTimeout(() => { el.style.transition = ''; }, 280);
      } else {
        requestAnimationFrame(() => { el.style.transition = ''; main.style.transition = ''; });
      }
    }, 290);
  };
  el.addEventListener('touchend', finish, { passive: true });
  el.addEventListener('touchcancel', () => { if (drag?.active) finish(); drag = null; }, { passive: true });
}

export function initShell() {
  initSwipeBack();
  $('#screen-back').innerHTML = ic('back');
  $('#screen-back').onclick = () => { if (state.stack.length) popScreen(); };
  if (inTelegram) tg.BackButton.onClick(() => { if (state.stack.length) popScreen(); });

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-close-sheet]')) closeSheet();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#sheet').hidden) closeSheet();
    else if (state.stack.length) popScreen();
  });
  if (inTelegram) tg.onEvent('themeChanged', applyTheme);
}
