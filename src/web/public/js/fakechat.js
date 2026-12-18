import { state } from './state.js';
import { $, $$, esc, ic, copyText, fmtNum } from './util.js';
import { toast, openSheet, closeSheet, setMain, confirmSheet } from './ui.js';
import { api } from './api.js';
import { showFinishedTask } from './tasks.js';
import { haptic } from './tg.js';

/* Конструктор «Фейк-переписка» (iOS). Предпросмотр - HTML с теми же размерами, что у серверного рендера
   (fakechat/ios-theme.json); итоговую картинку рисует сервер. Предпросмотр приблизительный: шрифт и хвосты пузырей
   могут немного отличаться от PNG. Черновик живёт, пока открыто приложение. */

const LANGS = ['ru', 'uk', 'en'];
const LANG_NAMES = { ru: 'Русский', uk: 'Українська', en: 'English' };
const STATUS_MODES = ['online', 'recently', 'at', 'minutesAgo', 'hoursAgo', 'daysAgo', 'longAgo'];
const STATUS_LABEL_KEY = { online: 'statusOnline', recently: 'statusRecently', at: 'statusAt', minutesAgo: 'statusMinutes', hoursAgo: 'statusHours', daysAgo: 'statusDays', longAgo: 'statusLong' };
const CLIP_SVG = '<svg viewBox="-9 -9 18 18" width="22" height="22" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><g transform="rotate(45) scale(1.05)"><path d="M1.5 -2.5V4.5A1.5 1.5 0 0 1 -1.5 4.5V-5.5A2.5 2.5 0 0 1 3.5 -5.5V6A3.5 3.5 0 0 1 -3.5 6V-3"/></g></svg>';
const MIC_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"><rect x="8.5" y="3" width="7" height="13" rx="3.5"/><path d="M5 12a7 7 0 0 0 14 0M12 19v3"/></svg>';
const DEFAULT_BUBBLES = { outFrom: '#3E8B3A', outTo: '#7CA640', in: '#2B2638', inAlpha: 0.9 };

let theme = null;
const dictionaries = {};
let limits = { maxMessages: 50, maxText: 1000, maxImageMb: 5, maxWallpapers: 3 };
let wallpapers = { presets: [], mine: [], max: 3 };
let pricing = null; // { free, freeLeft, freeTotal, freePeriod, resetAt, price, fullPrice, discountPct, balance }

const pad = (n) => String(n).padStart(2, '0');
const nowHHMM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function startLang() {
  const l = String(state.me?.lang || 'ru').slice(0, 2).toLowerCase();
  return LANGS.includes(l) ? l : 'ru';
}

// Черновик: модель + то, что не отправляется как JSON (фото аватара).
const fc = {
  lang: startLang(),
  me: { nick: 'Я' },
  contact: { nick: '', status: { mode: 'online', value: 5, time: '12:00' }, avatar: { type: 'letter', letter: '', color: '#7B6CF6' } },
  phone: { enabled: true, time: nowHHMM(), silent: false, signal: 4, network: 'wifi', wifiBars: 3, mobile: '5G', battery: 85, charging: false, lowPower: false },
  wallpaper: { id: 'preset-1' },
  bubbles: { ...DEFAULT_BUBBLES },
  options: { inputBar: true, output: 'fit' },
  messages: [],
  nextId: 1,
  avatarBlob: null,
  avatarUrl: null,
  tab: 'chat',
};

const t = (key) => dictionaries[fc.lang]?.ui?.[key] ?? dictionaries.ru?.ui?.[key] ?? key;

async function loadAssets() {
  if (!theme) theme = await (await fetch('fakechat/ios-theme.json')).json();
  await Promise.all(LANGS.map(async (l) => {
    if (!dictionaries[l]) dictionaries[l] = await (await fetch(`fakechat/i18n/${l}.json`)).json();
  }));
}

/* ------------------------------------------------------------------ данные для текста на картинке */

function plural(lang, n, forms) {
  const a = Math.abs(n);
  if (lang === 'en') return a === 1 ? forms[0] : forms[1];
  const m10 = a % 10; const m100 = a % 100;
  if (m10 === 1 && m100 !== 11) return forms[0];
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return forms[1];
  return forms[2];
}

function statusLabel() {
  const img = dictionaries[fc.lang].img;
  const s = fc.contact.status;
  if (['online', 'recently', 'longAgo'].includes(s.mode)) return img.status[s.mode];
  if (s.mode === 'at') return img.status.at.replace('{t}', s.time || '12:00');
  const unit = { minutesAgo: 'minutes', hoursAgo: 'hours', daysAgo: 'days' }[s.mode];
  const n = Math.max(1, Math.min(999, Math.round(Number(s.value) || 1)));
  return img.status[s.mode].replace('{n}', n).replace('{u}', plural(fc.lang, n, img.units[unit]));
}

/* ------------------------------------------------------------------ предпросмотр */

function previewHtml() {
  const T = theme;
  const img = dictionaries[fc.lang].img;
  const contactNick = fc.contact.nick || 'Контакт';
  const wp = [...wallpapers.presets, ...wallpapers.mine].find((w) => w.id === fc.wallpaper.id);
  const phoneOn = fc.phone.enabled;
  const byId = new Map(fc.messages.map((m) => [m.id, m]));
  const letter = (fc.contact.avatar.letter || Array.from(contactNick.trim())[0] || '?').toUpperCase();
  const avatar = fc.avatarUrl && fc.contact.avatar.type === 'photo'
    ? `<img src="${fc.avatarUrl}" alt="">`
    : `<span>${esc(letter)}</span>`;

  const flags = fc.messages.map((m, i) => {
    const same = (a, b) => a && b && a.type !== 'date' && b.type !== 'date' && Boolean(a.out) === Boolean(b.out);
    return { first: !same(fc.messages[i - 1], m), last: !same(m, fc.messages[i + 1]) };
  });

  const rows = fc.messages.map((m, i) => {
    const prev = fc.messages[i - 1];
    const gap = !prev ? 0 : (m.type === 'date' || prev.type === 'date') ? T.datePill.marginY : (flags[i].first ? T.bubble.gapBetweenGroups : T.bubble.gapInGroup);
    const style = `margin-top:${gap}px`;
    if (m.type === 'date') return `<div class="fcp-date" style="${style}"><span>${esc(m.text)}</span></div>`;
    if (m.type === 'sticker') return `<div class="fcp-row ${m.out ? 'o' : 'i'}" style="${style}"><span class="fcp-sticker">${esc(m.emoji || '🙂')}</span></div>`;

    let reply = '';
    if (m.replyTo && byId.has(m.replyTo)) {
      const tg = byId.get(m.replyTo);
      const quote = tg.type === 'text' ? tg.text : ({ photo: img.photo, voice: '🎤', sticker: tg.emoji || '🙂' })[tg.type] || '';
      reply = `<div class="fcp-reply"><b>${esc(tg.out ? fc.me.nick || 'Я' : contactNick)}</b><span>${esc(quote)}</span></div>`;
    }
    let media = '';
    if (m.type === 'photo') media = `<div class="fcp-photo">🖼 ${esc(img.photo)}</div>`;
    if (m.type === 'voice') media = `<div class="fcp-voice"><i></i><span class="bars"></span><em>${esc(m.duration || '0:05')}</em></div>`;
    const meta = `<span class="fcp-meta">${m.edited ? `${esc(img.edited)} ` : ''}${esc(m.time || '')}${m.out ? '<svg viewBox="0 0 14 10" width="14" height="10"><path d="M1 5.5l3 3 6-7M5.5 5.5l3 3 5.5-7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>' : ''}</span>`;
    const cls = ['fcb', m.out ? 'out' : 'in', flags[i].first ? 'first' : '', flags[i].last ? 'last' : ''].join(' ');
    return `<div class="fcp-row ${m.out ? 'o' : 'i'}" style="${style}"><div class="${cls}">${reply}${media}${m.text ? `<span class="fcp-text">${esc(m.text)}</span>` : ''}${meta}</div></div>`;
  }).join('');

  const status = phoneOn ? `
    <div class="fcp-status"><span class="tm">${esc(fc.phone.time)}</span>${fc.phone.silent ? '<span class="bell">🔕</span>' : ''}
      <span class="sp"></span><span class="sig">${'▮'.repeat(fc.phone.signal)}</span>${fc.phone.network === 'wifi' ? '<span>􀙇</span>' : fc.phone.network === 'mobile' ? `<span class="net">${esc(fc.phone.mobile)}</span>` : ''}
      <span class="bat" style="--c:${fc.phone.charging ? T.battery.charging : fc.phone.lowPower ? T.battery.lowPower : fc.phone.battery <= T.battery.lowAt ? T.battery.low : '#fff'};--p:${fc.phone.battery}%"><b>${fc.phone.battery}</b></span></div>` : '';

  const input = fc.options.inputBar ? `
    <div class="fcp-input"><span class="g c">${CLIP_SVG}</span><span class="g p">${esc(img.placeholder)}</span><span class="g c">${MIC_SVG}</span></div>` : '';

  const wpStyle = wp ? `background-image:url('${esc(wp.url)}')` : '';
  return `
    <div class="fcp ${phoneOn ? 'ph' : ''} ${fc.options.output === 'phone' ? 'full' : ''}" style="${wpStyle}">
      ${status}
      <div class="fcp-head"><span class="g c">‹</span>
        <span class="g p"><b>${esc(contactNick)}</b><small class="${fc.contact.status.mode === 'online' ? 'on' : ''}">${esc(statusLabel())}</small></span>
        <span class="av" style="background:${esc(fc.contact.avatar.color)}">${avatar}</span></div>
      <div class="fcp-msgs">${rows || `<p class="fcp-empty">${esc(t('empty'))}</p>`}</div>
      ${input}
    </div>`;
}

/** Градиент исходящих пузырей непрерывен по высоте кадра: каждому пузырю сдвигается один общий градиент. */
function paintBubbles(root) {
  const frame = $('.fcp', root);
  if (!frame) return;
  const k = frame.getBoundingClientRect().height / frame.offsetHeight || 1;
  const h = frame.offsetHeight;
  const fr = frame.getBoundingClientRect();
  frame.style.setProperty('--out-from', fc.bubbles.outFrom);
  frame.style.setProperty('--out-to', fc.bubbles.outTo);
  frame.style.setProperty('--in', fc.bubbles.in);
  frame.style.setProperty('--in-a', String(fc.bubbles.inAlpha));
  $$('.fcb.out', frame).forEach((b) => {
    const top = (b.getBoundingClientRect().top - fr.top) / k;
    b.style.backgroundImage = `linear-gradient(to bottom, ${fc.bubbles.outFrom}, ${fc.bubbles.outTo})`;
    b.style.backgroundSize = `100% ${h}px`;
    b.style.backgroundPosition = `0 ${-top}px`;
  });
}

function fitPreview(root) {
  const holder = $('#fc-preview', root);
  const frame = $('.fcp', holder);
  if (!frame) return;
  const scale = Math.min(1, holder.clientWidth / theme.width);
  frame.style.transform = `scale(${scale})`;
  frame.style.transformOrigin = 'top left';
  holder.style.height = `${frame.offsetHeight * scale}px`;
  paintBubbles(holder);
}

function drawPreview(root) {
  const holder = $('#fc-preview', root);
  if (!holder) return;
  holder.innerHTML = previewHtml();
  requestAnimationFrame(() => fitPreview(root));
}

/* ------------------------------------------------------------------ сообщения */

const realMessages = () => fc.messages.filter((m) => m.type !== 'date');
const lastTime = () => [...fc.messages].reverse().find((m) => m.time)?.time;
function nextTime() {
  const last = lastTime();
  if (!last) return nowHHMM();
  const [h, m] = last.split(':').map(Number);
  const total = (h * 60 + m + 1) % 1440;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

function messageBrief(m) {
  if (m.type === 'date') return `— ${m.text} —`;
  if (m.type === 'sticker') return `${m.emoji} (${t('typeSticker')})`;
  if (m.type === 'voice') return `🎤 ${m.duration}`;
  if (m.type === 'photo') return `🖼 ${m.text || t('typePhoto')}`;
  return m.text;
}

function messageListHtml() {
  if (!fc.messages.length) return `<div class="empty">${esc(t('empty'))}</div>`;
  return `<div class="list">${fc.messages.map((m, i) => `
    <div class="fc-msg ${m.out ? 'o' : ''}" data-i="${i}">
      <button class="fc-msg-main" data-edit="${i}"><span class="side">${m.type === 'date' ? '' : (m.out ? '→' : '←')}</span>
        <span class="gr"><b>${esc(messageBrief(m).slice(0, 80))}</b><small>${esc(m.time || '')}</small></span></button>
      <span class="fc-msg-acts">
        <button data-mv="${i}:-1" ${i === 0 ? 'disabled' : ''} aria-label="↑">${ic('up')}</button>
        <button data-mv="${i}:1" ${i === fc.messages.length - 1 ? 'disabled' : ''} aria-label="↓">${ic('down')}</button>
      </span>
    </div>`).join('')}</div>`;
}

function openMessageEditor(index, root) {
  const existing = index === null ? null : fc.messages[index];
  const draft = existing ? { ...existing } : { id: fc.nextId, type: 'text', out: false, text: '', time: nextTime(), edited: false, duration: '0:05', emoji: '🙂' };
  const others = fc.messages.filter((m, i) => m.type !== 'date' && (index === null || i < index));

  const field = (label, control) => `<label class="field"><span class="lab"><span>${esc(label)}</span></span>${control}</label>`;
  openSheet(`
    <h3>${esc(existing ? t('edit') : t('addMessage'))}</h3>
    <div class="stack" id="fc-form">
      ${field(t('type'), `<select id="fm-type">${['text', 'photo', 'voice', 'sticker', 'date'].map((k) => `<option value="${k}" ${draft.type === k ? 'selected' : ''}>${esc(t(`type${k[0].toUpperCase()}${k.slice(1)}`))}</option>`).join('')}</select>`)}
      <div id="fm-side" class="opts"><button class="ch" data-side="0" aria-pressed="${!draft.out}">${esc(t('fromContact'))}</button><button class="ch" data-side="1" aria-pressed="${Boolean(draft.out)}">${esc(t('fromMe'))}</button></div>
      <div id="fm-text">${field(t('text'), `<textarea id="fm-text-in" rows="3" maxlength="${limits.maxText}">${esc(draft.text || '')}</textarea>`)}</div>
      <div id="fm-voice">${field(t('duration'), `<input id="fm-dur" type="text" inputmode="numeric" value="${esc(draft.duration || '0:05')}" maxlength="5">`)}</div>
      <div id="fm-sticker">${field(t('emoji'), `<input id="fm-emoji" type="text" value="${esc(draft.emoji || '🙂')}" maxlength="8">`)}</div>
      <div id="fm-time">${field(t('time'), `<input id="fm-time-in" type="time" value="${esc(draft.time || '')}">`)}</div>
      <div id="fm-reply">${field(t('replyTo'), `<select id="fm-reply-in"><option value="">${esc(t('none'))}</option>${others.map((m) => `<option value="${m.id}" ${draft.replyTo === m.id ? 'selected' : ''}>${esc(messageBrief(m).slice(0, 40))}</option>`).join('')}</select>`)}</div>
      <label class="check-row" id="fm-edited"><input type="checkbox" id="fm-edited-in" ${draft.edited ? 'checked' : ''}><span>${esc(t('edited'))}</span></label>
      <div class="row"><button class="btn" id="fm-save">${esc(t('save'))}</button><button class="btn ghost" data-close-sheet>${esc(t('cancel'))}</button></div>
      ${existing ? `<div class="row"><button class="btn alt" id="fm-dup">${esc(t('duplicate'))}</button><button class="btn alt" id="fm-del">${esc(t('delete'))}</button></div>` : ''}
    </div>`);

  const pan = $('#sheet-pan');
  const sync = () => {
    const type = $('#fm-type', pan).value;
    const show = (id, on) => { $(id, pan).hidden = !on; };
    show('#fm-side', type !== 'date');
    show('#fm-text', type === 'text' || type === 'photo' || type === 'date');
    show('#fm-voice', type === 'voice');
    show('#fm-sticker', type === 'sticker');
    show('#fm-time', type !== 'date');
    show('#fm-reply', type !== 'date');
    show('#fm-edited', type === 'text' || type === 'photo');
  };
  let out = Boolean(draft.out);
  $$('[data-side]', pan).forEach((b) => { b.onclick = () => { out = b.dataset.side === '1'; $$('[data-side]', pan).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }; });
  $('#fm-type', pan).onchange = sync;
  sync();

  const read = () => {
    const type = $('#fm-type', pan).value;
    const msg = { id: draft.id, type };
    if (type === 'date') {
      msg.text = $('#fm-text-in', pan).value.trim().slice(0, 40);
      if (!msg.text) { toast(t('text')); return null; }
      return msg;
    }
    msg.out = out;
    msg.time = $('#fm-time-in', pan).value || nextTime();
    msg.status = 'read';
    if (type === 'text' || type === 'photo') msg.text = $('#fm-text-in', pan).value.trim();
    if (type === 'text' && !msg.text) { toast(t('text')); return null; }
    if (type === 'voice') { const d = $('#fm-dur', pan).value.trim(); msg.duration = /^\d{1,2}:[0-5]\d$/.test(d) ? d : '0:05'; }
    if (type === 'sticker') msg.emoji = Array.from($('#fm-emoji', pan).value.trim()).slice(0, 4).join('') || '🙂';
    msg.edited = (type === 'text' || type === 'photo') && $('#fm-edited-in', pan).checked;
    const rep = Number($('#fm-reply-in', pan).value);
    if (rep) msg.replyTo = rep;
    return msg;
  };

  $('#fm-save', pan).onclick = () => {
    const msg = read();
    if (!msg) return;
    if (existing) fc.messages[index] = msg;
    else {
      if (msg.type !== 'date' && realMessages().length >= limits.maxMessages) { toast(`${t('tooMany')}: ${limits.maxMessages}`); return; }
      fc.messages.push(msg);
      fc.nextId += 1;
    }
    closeSheet();
    haptic('light');
    refreshChatTab(root);
  };
  if (existing) {
    $('#fm-del', pan).onclick = () => { fc.messages.splice(index, 1); closeSheet(); refreshChatTab(root); };
    $('#fm-dup', pan).onclick = () => {
      if (existing.type !== 'date' && realMessages().length >= limits.maxMessages) { toast(`${t('tooMany')}: ${limits.maxMessages}`); return; }
      fc.messages.splice(index + 1, 0, { ...existing, id: fc.nextId });
      fc.nextId += 1;
      closeSheet();
      refreshChatTab(root);
    };
  }
}

function openScriptSheet(root) {
  openSheet(`
    <h3>${esc(t('pasteScript'))}</h3>
    <p style="color:var(--hint);font-size:13px">${esc(t('scriptHint'))}</p>
    <textarea id="fc-script" rows="8" spellcheck="false" placeholder="${esc(dictionaries[fc.lang].ui.scriptExample)}"></textarea>
    <div id="fc-script-errors"></div>
    <div class="row"><button class="btn" id="fc-script-apply">${esc(t('scriptApply'))}</button><button class="btn ghost" data-close-sheet>${esc(t('cancel'))}</button></div>`);
  const pan = $('#sheet-pan');
  $('#fc-script-apply', pan).onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await api.fakechat.parseScript($('#fc-script', pan).value);
      if (res.errors?.length) {
        $('#fc-script-errors', pan).innerHTML = `<div class="banner err"><div><b>${esc(t('scriptErrors'))}</b>${res.errors.map((er) => `<div>${er.line ? `${esc(t('line'))} ${er.line}: ` : ''}${esc(er.message)}</div>`).join('')}</div></div>`;
        return;
      }
      fc.messages = res.messages;
      fc.nextId = Math.max(0, ...res.messages.map((m) => m.id)) + 1;
      closeSheet();
      refreshChatTab(root);
    } catch (err) { toast(err.message); } finally { btn.disabled = false; }
  };
}

async function copyScript() {
  if (!realMessages().length) return toast(t('empty'));
  try {
    const { script } = await api.fakechat.serializeScript(fc.messages);
    await copyText(script);
    toast(t('scriptCopied'));
  } catch (err) { toast(err.message); }
}

/* ------------------------------------------------------------------ вкладки */

function chatTabHtml() {
  const s = fc.contact.status;
  return `
    <div class="card">
      <label class="field"><span class="lab"><span>${esc(t('contactNick'))}</span></span><input id="fc-nick" type="text" maxlength="40" value="${esc(fc.contact.nick)}" placeholder="Контакт"></label>
      <label class="field"><span class="lab"><span>${esc(t('myNick'))}</span></span><input id="fc-me" type="text" maxlength="40" value="${esc(fc.me.nick)}"></label>
      <label class="field"><span class="lab"><span>${esc(t('statusMode'))}</span></span>
        <select id="fc-status">${STATUS_MODES.map((m) => `<option value="${m}" ${s.mode === m ? 'selected' : ''}>${esc(t(STATUS_LABEL_KEY[m]))}</option>`).join('')}</select></label>
      <label class="field" id="fc-status-n" ${['minutesAgo', 'hoursAgo', 'daysAgo'].includes(s.mode) ? '' : 'hidden'}><span class="lab"><span>${esc(t('statusN'))}</span></span><input id="fc-status-n-in" type="number" min="1" max="999" value="${esc(s.value)}"></label>
      <label class="field" id="fc-status-t" ${s.mode === 'at' ? '' : 'hidden'}><span class="lab"><span>${esc(t('time'))}</span></span><input id="fc-status-t-in" type="time" value="${esc(s.time)}"></label>
      <div class="field"><span class="lab"><span>${esc(t('avatar'))}</span></span>
        <div class="opts">
          ${theme.avatarColors.map((c) => `<button class="ch fc-sw" data-color="${c}" style="background:${c}" aria-pressed="${fc.contact.avatar.color.toLowerCase() === c.toLowerCase()}" aria-label="${c}"></button>`).join('')}
        </div>
        <div class="row"><button class="btn alt small" id="fc-avatar-up">${esc(fc.avatarBlob ? t('avatarReplace') : t('avatarUpload'))}</button>${fc.avatarBlob ? `<button class="btn ghost small" id="fc-avatar-del">${esc(t('avatarDelete'))}</button>` : ''}</div>
        <input type="file" id="fc-avatar-file" accept="image/jpeg,image/png,image/webp" hidden>
      </div>
    </div>
    <h2>${esc(t('messages'))} <small style="color:var(--hint)">${realMessages().length}/${limits.maxMessages}</small></h2>
    <div id="fc-list">${messageListHtml()}</div>
    <div class="row"><button class="btn" id="fc-add">${esc(t('addMessage'))}</button></div>
    <div class="row"><button class="btn alt" id="fc-paste">${ic('paste')} ${esc(t('pasteScript'))}</button><button class="btn alt" id="fc-copy">${ic('copy')} ${esc(t('copyScript'))}</button></div>`;
}

function lookTabHtml() {
  const p = fc.phone;
  const wpTile = (w, mine) => `<div class="fc-wp ${fc.wallpaper.id === w.id ? 'on' : ''}" data-wp="${esc(w.id)}" style="background-image:url('${esc(w.url)}')">${mine ? `<button class="fc-wp-del" data-wp-del="${esc(w.id)}" aria-label="${esc(t('wallpaperDelete'))}">${ic('close')}</button>` : ''}</div>`;
  const sw = (key, label, checked) => `<label class="switch-row"><span class="lab"><b>${esc(label)}</b></span><input type="checkbox" data-opt="${key}" ${checked ? 'checked' : ''}></label>`;
  return `
    <div class="card">
      <h3>${esc(t('language'))}</h3>
      <div class="opts">${LANGS.map((l) => `<button class="ch" data-lang="${l}" aria-pressed="${fc.lang === l}">${LANG_NAMES[l]}</button>`).join('')}</div>
      <h3>${esc(t('uiVersion'))}</h3>
      <div class="opts"><button class="ch" aria-pressed="true">${esc(t('uiIos'))}</button><button class="ch" disabled>${esc(t('uiDesktopSoon'))}</button></div>
    </div>
    <div class="card">
      <h3>${esc(t('wallpaper'))}</h3>
      <div class="fc-wps">${wallpapers.presets.map((w) => wpTile(w, false)).join('')}${wallpapers.mine.map((w) => wpTile(w, true)).join('')}</div>
      <input type="file" id="fc-wp-file" accept="image/jpeg,image/png,image/webp" hidden>
      <button class="btn alt" id="fc-wp-up" ${wallpapers.mine.length >= wallpapers.max ? 'disabled' : ''}>${ic('plus')} ${esc(t('wallpaperUpload'))} (${wallpapers.mine.length}/${wallpapers.max})</button>
      ${wallpapers.mine.length >= wallpapers.max && !state.me?.premium?.active ? `<p class="note">${esc(t('wallpaperPremium'))}</p>` : ''}
    </div>
    <div class="card">
      <h3>${esc(t('bubbles'))}</h3>
      <div class="fc-colors">
        <label>${esc(t('outFrom'))}<input type="color" data-color-key="outFrom" value="${fc.bubbles.outFrom.toLowerCase()}"></label>
        <label>${esc(t('outTo'))}<input type="color" data-color-key="outTo" value="${fc.bubbles.outTo.toLowerCase()}"></label>
        <label>${esc(t('inColor'))}<input type="color" data-color-key="in" value="${fc.bubbles.in.toLowerCase()}"></label>
      </div>
      <label class="param-label"><span>${esc(t('inAlpha'))}</span><output id="fc-alpha-out">${Math.round(fc.bubbles.inAlpha * 100)}%</output></label>
      <input type="range" min="20" max="100" value="${Math.round(fc.bubbles.inAlpha * 100)}" id="fc-alpha">
      <button class="btn ghost small" id="fc-colors-reset">${esc(t('reset'))}</button>
    </div>
    <div class="card">
      <h3>${esc(t('phoneMode'))}</h3>
      ${sw('phone.enabled', t('phoneMode'), p.enabled)}
      ${p.enabled ? `
        <label class="field"><span class="lab"><span>${esc(t('phoneTime'))}</span></span><input type="time" data-phone="time" value="${esc(p.time)}"></label>
        ${sw('phone.silent', t('silent'), p.silent)}
        <label class="field"><span class="lab"><span>${esc(t('signal'))}</span></span><input type="range" min="0" max="4" data-phone="signal" value="${p.signal}"></label>
        <label class="field"><span class="lab"><span>${esc(t('network'))}</span></span><select data-phone="network">
          <option value="wifi" ${p.network === 'wifi' ? 'selected' : ''}>${esc(t('netWifi'))}</option><option value="mobile" ${p.network === 'mobile' ? 'selected' : ''}>${esc(t('netMobile'))}</option><option value="none" ${p.network === 'none' ? 'selected' : ''}>${esc(t('netNone'))}</option></select></label>
        <label class="field"><span class="lab"><span>${esc(t('battery'))}</span></span><input type="number" min="0" max="100" data-phone="battery" value="${p.battery}"></label>
        ${sw('phone.charging', t('charging'), p.charging)}
        ${sw('phone.lowPower', t('lowPower'), p.lowPower)}` : ''}
      ${sw('options.inputBar', t('inputBar'), fc.options.inputBar)}
      <label class="field"><span class="lab"><span>${esc(t('outputMode'))}</span></span><select id="fc-output">
        <option value="fit" ${fc.options.output === 'fit' ? 'selected' : ''}>${esc(t('outFit'))}</option><option value="phone" ${fc.options.output === 'phone' ? 'selected' : ''}>${esc(t('outPhone'))}</option></select></label>
    </div>`;
}

/* ------------------------------------------------------------------ привязка событий */

function refreshChatTab(root) {
  $('#fc-list', root).innerHTML = messageListHtml();
  bindList(root);
  const h = $('h2 small', root);
  if (h) h.textContent = `${realMessages().length}/${limits.maxMessages}`;
  drawPreview(root);
}

function bindList(root) {
  $$('[data-edit]', root).forEach((b) => { b.onclick = () => openMessageEditor(Number(b.dataset.edit), root); });
  $$('[data-mv]', root).forEach((b) => {
    b.onclick = () => {
      const [i, d] = b.dataset.mv.split(':').map(Number);
      [fc.messages[i], fc.messages[i + d]] = [fc.messages[i + d], fc.messages[i]];
      refreshChatTab(root);
    };
  });
}

async function downscaleAvatar(file) {
  const bitmap = await createImageBitmap(file);
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const side = Math.min(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blob'))), 'image/jpeg', 0.88));
}

function bindChatTab(root) {
  const bindText = (id, apply) => { const el = $(id, root); if (el) el.oninput = () => { apply(el.value); drawPreview(root); }; };
  bindText('#fc-nick', (v) => { fc.contact.nick = v.slice(0, 40); });
  bindText('#fc-me', (v) => { fc.me.nick = v.slice(0, 40); });
  bindText('#fc-status-n-in', (v) => { fc.contact.status.value = Number(v) || 1; });
  bindText('#fc-status-t-in', (v) => { fc.contact.status.time = v || '12:00'; });
  $('#fc-status', root).onchange = (e) => {
    fc.contact.status.mode = e.target.value;
    $('#fc-status-n', root).hidden = !['minutesAgo', 'hoursAgo', 'daysAgo'].includes(e.target.value);
    $('#fc-status-t', root).hidden = e.target.value !== 'at';
    drawPreview(root);
  };
  $$('[data-color]', root).forEach((b) => {
    b.onclick = () => {
      fc.contact.avatar.color = b.dataset.color;
      $$('[data-color]', root).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      drawPreview(root);
    };
  });
  const fileInput = $('#fc-avatar-file', root);
  $('#fc-avatar-up', root).onclick = () => fileInput.click();
  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    if (file.size > limits.maxImageMb * 1048576) return toast(`> ${limits.maxImageMb} MB`);
    try {
      fc.avatarBlob = await downscaleAvatar(file);
      if (fc.avatarUrl) URL.revokeObjectURL(fc.avatarUrl);
      fc.avatarUrl = URL.createObjectURL(fc.avatarBlob);
      fc.contact.avatar = { ...fc.contact.avatar, type: 'photo' };
      renderTab(root);
    } catch (err) { toast(t('fail')); }
  };
  $('#fc-avatar-del', root)?.addEventListener('click', () => {
    fc.avatarBlob = null;
    if (fc.avatarUrl) URL.revokeObjectURL(fc.avatarUrl);
    fc.avatarUrl = null;
    fc.contact.avatar = { ...fc.contact.avatar, type: 'letter' };
    renderTab(root);
  });
  $('#fc-add', root).onclick = () => openMessageEditor(null, root);
  $('#fc-paste', root).onclick = () => openScriptSheet(root);
  $('#fc-copy', root).onclick = copyScript;
  bindList(root);
}

async function reloadWallpapers(root) {
  try { wallpapers = await api.fakechat.wallpapers(); } catch (err) { /* список остаётся прежним */ }
  if (!wallpapers.presets.some((w) => w.id === fc.wallpaper.id) && !wallpapers.mine.some((w) => w.id === fc.wallpaper.id)) fc.wallpaper.id = 'preset-1';
  renderTab(root);
}

function bindLookTab(root) {
  $$('[data-lang]', root).forEach((b) => { b.onclick = () => { fc.lang = b.dataset.lang; renderAll(root); }; });
  $$('[data-wp]', root).forEach((tile) => {
    tile.onclick = (e) => {
      if (e.target.closest('[data-wp-del]')) return;
      fc.wallpaper.id = tile.dataset.wp;
      $$('[data-wp]', root).forEach((x) => x.classList.toggle('on', x === tile));
      drawPreview(root);
    };
  });
  $$('[data-wp-del]', root).forEach((b) => {
    b.onclick = async (e) => {
      e.stopPropagation();
      try { await api.fakechat.deleteWallpaper(b.dataset.wpDel); toast(t('wallpaperDeleted')); await reloadWallpapers(root); } catch (err) { toast(err.message); }
    };
  });
  const wpFile = $('#fc-wp-file', root);
  $('#fc-wp-up', root).onclick = () => wpFile.click();
  wpFile.onchange = async () => {
    const file = wpFile.files[0];
    wpFile.value = '';
    if (!file) return;
    if (file.size > limits.maxImageMb * 1048576) return toast(`> ${limits.maxImageMb} MB`);
    try {
      const saved = await api.fakechat.uploadWallpaper(file);
      fc.wallpaper.id = saved.id;
      toast(t('wallpaperUploaded'));
      await reloadWallpapers(root);
    } catch (err) { toast(err.message); }
  };
  $$('[data-color-key]', root).forEach((inp) => { inp.oninput = () => { fc.bubbles[inp.dataset.colorKey] = inp.value.toUpperCase(); drawPreview(root); }; });
  $('#fc-alpha', root).oninput = (e) => { fc.bubbles.inAlpha = Number(e.target.value) / 100; $('#fc-alpha-out', root).textContent = `${e.target.value}%`; drawPreview(root); };
  $('#fc-colors-reset', root).onclick = () => { fc.bubbles = { ...DEFAULT_BUBBLES }; renderTab(root); };
  $$('[data-opt]', root).forEach((box) => {
    box.onchange = () => {
      const [group, key] = box.dataset.opt.split('.');
      fc[group][key] = box.checked;
      if (key === 'enabled') renderTab(root); else drawPreview(root);
    };
  });
  $$('[data-phone]', root).forEach((inp) => {
    inp.oninput = () => {
      const key = inp.dataset.phone;
      fc.phone[key] = ['signal', 'battery'].includes(key) ? Math.min(key === 'signal' ? 4 : 100, Math.max(0, Number(inp.value) || 0)) : inp.value;
      if (key === 'time' && !inp.value) fc.phone.time = nowHHMM();
      drawPreview(root);
    };
  });
  $('#fc-output', root).onchange = (e) => { fc.options.output = e.target.value; drawPreview(root); };
}

function renderTab(root) {
  const body = $('#fc-tab-body', root);
  body.innerHTML = fc.tab === 'chat' ? chatTabHtml() : lookTabHtml();
  $$('[data-fctab]', root).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.fctab === fc.tab)));
  if (fc.tab === 'chat') bindChatTab(root); else bindLookTab(root);
  drawPreview(root);
}

/* ------------------------------------------------------------------ цена генерации */

const fill = (str, vars) => Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v)), str);

function generateLabel() {
  if (!pricing) return t('generate');
  return pricing.price > 0 ? fill(t('genPaid'), { p: fmtNum(pricing.price) }) : t('genFree');
}

function priceNoteHtml() {
  if (!pricing) return '';
  const lines = [];
  if (pricing.freePeriod === 'week') lines.push(fill(t('pricePremium'), { n: pricing.freeTotal, p: fmtNum(Math.round(pricing.fullPrice * (100 - pricing.discountPct) / 100)), d: pricing.discountPct }));
  else lines.push(fill(t('priceOnce'), { p: fmtNum(pricing.fullPrice) }));
  if (pricing.free) lines.push(fill(t('freeLeft'), { n: pricing.freeLeft }));
  else {
    lines.push(fill(t('priceCurrent'), { p: fmtNum(pricing.price) }));
    if (pricing.resetAt) lines.push(fill(t('freeReset'), { d: new Date(pricing.resetAt).toLocaleDateString(fc.lang === 'uk' ? 'uk-UA' : fc.lang === 'en' ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'long' }) }));
  }
  return lines.map((l) => `<div>${esc(l)}</div>`).join('');
}

function refreshPrice(root) {
  const box = $('#fc-price', root);
  if (box) box.innerHTML = priceNoteHtml();
  setMain(generateLabel(), () => generate(root));
}

/* ------------------------------------------------------------------ генерация */

function buildPayload() {
  const messages = fc.messages.map((m) => ({ ...m, time: m.time || nextTime() }));
  return {
    ui: 'ios', lang: fc.lang, chatType: 'private', me: fc.me, phone: fc.phone, wallpaper: fc.wallpaper, bubbles: fc.bubbles, options: fc.options,
    contact: { ...fc.contact, nick: fc.contact.nick || 'Контакт' }, messages,
  };
}

async function generate(root) {
  if (!realMessages().length) return toast(t('empty'));
  if (pricing && pricing.price > 0) {
    const ok = await confirmSheet({
      title: t('payTitle'),
      text: fill(t('payText'), { p: fmtNum(pricing.price), b: fmtNum(pricing.balance) }),
      confirmLabel: t('payConfirm'),
    });
    if (!ok) return;
  }
  setMain(t('generating'), () => {}, { disabled: true });
  try {
    const res = await api.fakechat.render(buildPayload(), fc.contact.avatar.type === 'photo' ? fc.avatarBlob : null);
    haptic('success');
    if (res.pricing) pricing = res.pricing;
    if (state.me && Number.isFinite(res.balance)) state.me.balance = res.balance;
    refreshPrice(root);
    // Экран результата открывается поверх конструктора; при возврате конструктор перерисуется сам (черновик хранится в fc).
    showFinishedTask(res.task);
  } catch (err) {
    haptic('error');
    if (err.code === 'no_funds') {
      try { pricing = (await api.fakechat.config()).pricing || pricing; } catch (e) { /* оставляем прежнюю цену */ }
      if (pricing && state.me) state.me.balance = pricing.balance;
      toast(pricing ? fill(t('noFunds'), { p: fmtNum(pricing.price), b: fmtNum(pricing.balance) }) : err.message);
      refreshPrice(root);
      return;
    }
    toast(err.message || t('fail'));
    setMain(generateLabel(), () => generate(root));
  }
}

/* ------------------------------------------------------------------ предупреждение */

const WARN_KEY = 'fc_warning_seen_v1';
const WARN_SECONDS = 5;
let warnSeenMemory = false;

function warningSeen() {
  if (warnSeenMemory) return true;
  try { return localStorage.getItem(WARN_KEY) === '1'; } catch (err) { return false; }
}
function markWarningSeen() {
  warnSeenMemory = true;
  try { localStorage.setItem(WARN_KEY, '1'); } catch (err) { /* хранилище недоступно: до перезапуска приложения не показываем снова */ }
}

/** Баннер с ознакомительным текстом: закрыть можно только через 5 секунд, показывается один раз.
    Потом его можно перечитать по кнопке «i» в заголовке. */
function mountWarning(root) {
  const info = $('#fc-info', root);
  if (info) {
    info.onclick = () => openSheet(`<h3>${esc(t('warningTitle'))}</h3><p>${esc(t('warning'))}</p><button class="btn" data-close-sheet>${esc(t('warningOk'))}</button>`);
  }
  const slot = $('#fc-warn-slot', root);
  if (!slot || warningSeen()) return;
  slot.innerHTML = `<div class="banner fc-warn" role="note">${ic('info')}<div class="fc-warn-body"><b>${esc(t('warningTitle'))}</b><span>${esc(t('warning'))}</span>
    <button class="btn small alt" id="fc-warn-close" disabled>${esc(t('warningWait').replace('{n}', WARN_SECONDS))}</button></div></div>`;
  const btn = $('#fc-warn-close', slot);
  let left = WARN_SECONDS;
  const timer = setInterval(() => {
    if (!btn.isConnected) { clearInterval(timer); return; }
    left -= 1;
    if (left > 0) { btn.textContent = t('warningWait').replace('{n}', left); return; }
    clearInterval(timer);
    btn.disabled = false;
    btn.textContent = t('warningOk');
  }, 1000);
  btn.onclick = () => {
    markWarningSeen();
    const box = $('.fc-warn', slot);
    box.classList.add('gone');
    setTimeout(() => { slot.innerHTML = ''; }, 300);
  };
}

function renderAll(root) {
  root.innerHTML = `
    <div class="tool-header"><span class="cat">${esc(state.catalog?.categories?.uti?.n || '')}</span><h2>${esc(t('title'))}</h2><button class="fc-info" id="fc-info" aria-label="${esc(t('warningInfo'))}">${ic('info')}</button></div>
    <div id="fc-warn-slot"></div>
    <div class="fc-preview-wrap"><div id="fc-preview" aria-label="${esc(t('preview'))}"></div></div>
    <div class="chat-chips view-tabs" role="tablist"><button class="ch" data-fctab="chat" role="tab">${esc(t('tabChat'))}</button><button class="ch" data-fctab="look" role="tab">${esc(t('tabLook'))}</button></div>
    <div id="fc-tab-body" class="stack"></div>
    <div id="fc-price" class="fc-price" aria-live="polite">${priceNoteHtml()}</div>`;
  $$('[data-fctab]', root).forEach((b) => { b.onclick = () => { fc.tab = b.dataset.fctab; renderTab(root); }; });
  renderTab(root);
  setMain(generateLabel(), () => generate(root));
  mountWarning(root);
}

export async function renderFakeChat(root) {
  root.innerHTML = '<div class="center-box" style="min-height:40vh"><div class="spinner"></div></div>';
  try {
    await loadAssets();
    const [cfg, wps] = await Promise.all([api.fakechat.config(), api.fakechat.wallpapers()]);
    limits = cfg.limits;
    pricing = cfg.pricing || null;
    wallpapers = wps;
  } catch (err) {
    root.innerHTML = `<div class="banner err">${ic('error')}<span>${esc(err.message || 'Не удалось загрузить')}</span></div>`;
    return;
  }
  renderAll(root);
  window.addEventListener('resize', () => { if (root.isConnected) fitPreview(root); });
}
