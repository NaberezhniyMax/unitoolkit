import { fmtNum } from '../util.js';

/* Общие эффекты для игр: конфетти, счётчик чисел, пульсация. Уважают "уменьшить движение" в настройках системы. */

export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const COLORS = ['#FFD166', '#EF476F', '#06D6A0', '#4D96FF', '#C77DFF', '#FFFFFF'];

/** Салют из конфетти поверх контейнера (исчезает сам). */
export function confetti(host, { count = 42, power = 1 } = {}) {
  if (!host || reducedMotion()) return;
  const layer = document.createElement('div');
  layer.className = 'confetti';
  for (let i = 0; i < count; i += 1) {
    const p = document.createElement('i');
    const angle = (Math.random() * 140 - 70) * (Math.PI / 180);
    const dist = (90 + Math.random() * 160) * power;
    p.style.setProperty('--dx', `${Math.sin(angle) * dist}px`);
    p.style.setProperty('--dy', `${-Math.cos(angle) * dist * 0.9}px`);
    p.style.setProperty('--rot', `${Math.random() * 720 - 360}deg`);
    p.style.background = COLORS[i % COLORS.length];
    p.style.animationDelay = `${Math.random() * 90}ms`;
    p.style.width = `${6 + Math.random() * 5}px`;
    p.style.height = `${8 + Math.random() * 6}px`;
    layer.appendChild(p);
  }
  host.appendChild(layer);
  setTimeout(() => layer.remove(), 2200);
}

/** Плавно меняет число в элементе (баланс, выигрыш). */
export function countTo(el, to, { ms = 800 } = {}) {
  if (!el) return;
  const from = Number(el.dataset.v ?? String(el.textContent).replace(/\D/g, '')) || 0;
  el.dataset.v = String(to);
  if (reducedMotion() || from === to) { el.textContent = fmtNum(to); return; }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / ms);
    const eased = 1 - (1 - t) ** 3;
    el.textContent = fmtNum(Math.round(from + (to - from) * eased));
    if (t < 1 && el.isConnected) requestAnimationFrame(step); else el.textContent = fmtNum(to);
  };
  requestAnimationFrame(step);
}

/** Одноразово проигрывает CSS-анимацию-класс на элементе. */
export function playClass(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

/** Вылетающая надпись "+500" над элементом. */
export function floatText(host, text, kind = 'good') {
  if (!host) return;
  const el = document.createElement('div');
  el.className = `float-text ${kind}`;
  el.textContent = text;
  host.appendChild(el);
  setTimeout(() => el.remove(), 1500);
}

export const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, reducedMotion() ? Math.min(ms, 60) : ms); });
