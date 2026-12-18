import { esc } from './util.js';
import { toast, openSheet, closeSheet } from './ui.js';

/* Чтение буфера обмена. На ПК внутри Telegram (особенно Telegram Web) браузер не даёт читать буфер из iframe:
   navigator.clipboard.readText() отклоняется. Поэтому порядок такой:
   1) метод Telegram WebApp (readTextFromClipboard), 2) navigator.clipboard, 3) окно с полем, куда вставляют текст вручную (Ctrl+V). */

const webApp = window.Telegram && window.Telegram.WebApp;

function viaTelegram() {
  return new Promise((resolve) => {
    if (!webApp || typeof webApp.readTextFromClipboard !== 'function' || !webApp.isVersionAtLeast?.('6.4')) { resolve(null); return; }
    let done = false;
    const finish = (value) => { if (!done) { done = true; resolve(value); } };
    try { webApp.readTextFromClipboard((text) => finish(typeof text === 'string' ? text : null)); } catch (err) { finish(null); }
    setTimeout(() => finish(null), 2500); // старые клиенты не вызывают callback
  });
}

async function viaBrowser() {
  try {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') return null;
    return await navigator.clipboard.readText();
  } catch (err) {
    return null;
  }
}

function manualPaste() {
  return new Promise((resolve) => {
    openSheet(`
      <h3>Вставьте текст</h3>
      <p>Браузер не разрешил читать буфер обмена. Нажмите в поле и вставьте текст (Ctrl+V или долгое касание).</p>
      <textarea id="paste-area" rows="4" autocomplete="off" spellcheck="false" placeholder="Ctrl+V"></textarea>
      <div class="row"><button class="btn" id="paste-ok">Готово</button><button class="btn ghost" data-close-sheet>Отмена</button></div>`);
    const area = document.getElementById('paste-area');
    const ok = document.getElementById('paste-ok');
    let settled = false;
    const finish = (value) => { if (settled) return; settled = true; closeSheet(); resolve(value); };
    area.addEventListener('paste', () => setTimeout(() => { if (area.value.trim()) finish(area.value); }, 0)); // вставили - сразу применяем
    ok.onclick = () => finish(area.value.trim() ? area.value : null);
    document.querySelectorAll('[data-close-sheet]').forEach((b) => b.addEventListener('click', () => finish(null)));
    setTimeout(() => area.focus(), 200);
  });
}

/** @returns {Promise<string|null>} текст из буфера; '' - буфер пуст; null - пользователь отказался */
export async function readClipboardText() {
  let text = await viaTelegram();
  if (text === null) text = await viaBrowser();
  if (text === null) text = await manualPaste();
  if (text === null) return null;
  if (!String(text).trim()) { toast('Буфер обмена пуст'); return ''; }
  return text;
}

export { esc };
