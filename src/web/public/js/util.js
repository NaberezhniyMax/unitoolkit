/* Общие мелочи: DOM-хелперы, иконки, форматирование, разметка результатов. */

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const IC = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  tools: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  game: '<rect x="2" y="7" width="20" height="12" rx="4"/><path d="M7 11v4M5 13h4M16 12h.01M18 14h.01"/>',
  profile: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  video: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m22 8-6 4 6 4z"/>',
  aud: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  img: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>',
  dev: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
  net: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20"/>',
  uti: '<path d="M14.7 6.3a4 4 0 0 0-5 5L3 18l3 3 6.7-6.7a4 4 0 0 0 5-5l-2.5 2.5-2.2-.5-.5-2.2z"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  check: '<path d="m5 13 4 4L19 7"/>',
  error: '<circle cx="12" cy="12" r="10"/><path d="M12 8v5M12 16h.01"/>',
  cancel: '<path d="M18 6 6 18M6 6l12 12"/>',
  retry: '<path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  paste: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>',
  bot: '<rect x="3" y="8" width="18" height="12" rx="3"/><path d="M12 8V4M8 14h.01M16 14h.01M9 18h6"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  send: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
  trash: '<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6M10 11v6M14 11v6"/>',
  msg: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  zip: '<path d="M21 8v13H3V8M1 3h22v5H1zM10 12h4"/>',
  star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
  crown: '<path d="m3 8 4.5 4L12 5l4.5 7L21 8l-2 11H5z"/>',
  bank: '<path d="M3 10 12 4l9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 20h18"/>',
  md: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 15V9l3 3.5L12 9v6M16 9v6M14 13l2 2 2-2"/>',
};

/** Розово-фиолетовая корона Premium. Градиент #crownGrad объявлен в index.html (скрытый svg с defs). */
export const crownHtml = (cls = '') => `<svg class="crown ${cls}" viewBox="0 0 24 24" role="img" aria-label="Premium"><title>Premium</title><path d="m3 8 4.5 4L12 5l4.5 7L21 8l-2 11H5z" fill="url(#crownGrad)" stroke="url(#crownGrad)" stroke-width="1.4" stroke-linejoin="round"/></svg>`;

/** Значок администратора: щит с белой звездой, градиент #adminGrad (объявлен в index.html). Стоит там же, где корона Premium. */
export const adminBadgeHtml = (cls = '') => `<svg class="admin-badge ${cls}" viewBox="0 0 24 24" role="img" aria-label="Администратор"><title>Администратор</title><path d="M12 2.6 4.6 5.5v5.9c0 4.6 3.1 8.3 7.4 10 4.3-1.7 7.4-5.4 7.4-10V5.5z" fill="url(#adminGrad)" stroke="url(#adminGrad)" stroke-width="1.2" stroke-linejoin="round"/><path d="M12 7.1 13.12 10.06 16.28 10.21 13.81 12.19 14.65 15.24 12 13.5 9.35 15.24 10.19 12.19 7.72 10.21 10.88 10.06z" fill="#fff" stroke="#fff" stroke-width=".6" stroke-linejoin="round"/></svg>`;

/** Значок статуса рядом с именем/логотипом: щит - администратору, корона - Premium (у админа с выданным Premium - оба), иначе пусто. */
export const statusBadgeHtml = (me, cls = '') => {
  const crown = me?.premium?.active ? crownHtml(cls) : '';
  return me?.role === 'admin' ? `${adminBadgeHtml(cls)}${crown}` : crown; // админу с выданным Premium - оба значка
};

export const ic = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${IC[name] || ''}</svg>`;

/**
 * Аватарка пользователя: фото из Telegram (initData.photo_url), а если его нет или оно не загрузилось - буква имени.
 * После вставки в DOM вызовите bindAvatars(корень): CSP запрещает inline-обработчики onerror.
 */
export function avatarHtml(me, size = 36, cls = '') {
  const initial = esc(((me?.name || 'Г').trim()[0] || 'Г').toUpperCase());
  const photo = me?.photoUrl ? `<img src="${esc(me.photoUrl)}" alt="" referrerpolicy="no-referrer" loading="lazy" draggable="false">` : '';
  return `<span class="avatar ${cls}" style="--s:${size}px" data-avatar>${photo}<i>${initial}</i></span>`;
}

export function bindAvatars(root = document) {
  root.querySelectorAll('[data-avatar] img').forEach((img) => {
    if (img.complete && img.naturalWidth === 0) img.remove();
    else img.addEventListener('error', () => img.remove(), { once: true });
  });
}

export function fmtSize(bytes) {
  if (!bytes) return '0 КБ';
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(1).replace('.', ',')} ГБ`;
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1).replace('.', ',')} МБ`;
  return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
}

export const fmtNum = (n) => Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

export function fmtDate(value) {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function fmtShortDate(value) {
  if (!value) return '-';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '-' : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function fmtDuration(ms) {
  const totalMin = Math.max(0, Math.ceil(ms / 60000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h && m) return `${h} ч ${m} мин`;
  if (h) return `${h} ч`;
  return `${Math.max(1, m)} мин`;
}

export function extOf(name) {
  const i = String(name || '').lastIndexOf('.');
  return i > 0 ? String(name).slice(i + 1).toLowerCase() : '';
}

/**
 * Безопасный мини-Markdown для ответов бота: *жирный*, _курсив_, `код`, ```блоки```.
 * Сначала экранируется весь HTML - вставить разметку из чужого текста невозможно.
 */
export function markdownLite(text) {
  const source = esc(String(text ?? '').replace(/\\([_*`[\]])/g, '$1'));
  const blocks = [];
  let html = source.replace(/```[a-z]*\n?([\s\S]*?)```/g, (_, code) => {
    blocks.push(`<pre>${code.replace(/\n$/, '')}</pre>`);
    return `\u0000${blocks.length - 1}\u0000`;
  });
  html = html
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,:;!?])/g, '$1<b>$2</b>')
    .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,:;!?])/g, '$1<i>$2</i>');
  return html.replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[Number(i)]);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    // Фолбэк для WebView без доступа к буферу обмена
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }
}

export const debounce = (fn, ms = 300) => {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
};
