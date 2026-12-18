import { api } from '../api.js';
import { state } from '../state.js';
import { $, $$, esc, fmtNum, copyText } from '../util.js';
import { toast, openSheet, closeSheet, pushScreen, popScreen, navigate, confirmSheet } from '../ui.js';
import { haptic, openTelegramLink } from '../tg.js';
import { createSocket } from '../ws.js';
import { syncBalance } from './bet.js';
import { POKER_TEXT } from './poker-i18n.js';

/* Покер: No-Limit Texas Hold'em. Игра идёт на сервере (games/poker), здесь - лобби, создание стола и сам стол.
   Экран стола полностью строится из снимков сервера (poker.snapshot): клиент ничего не считает за сервер и не знает чужих карт. */

const lang = () => { const l = String(state.me?.lang || 'ru').slice(0, 2).toLowerCase(); return POKER_TEXT[l] ? l : 'ru'; };
const t = (key) => POKER_TEXT[lang()][key] ?? POKER_TEXT.ru[key] ?? key;

const prefs = (() => {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem('pk_prefs') || '{}'); } catch (err) { /* нет хранилища - значения по умолчанию */ }
  return { lessMotion: Boolean(stored.lessMotion), fourColor: Boolean(stored.fourColor), sound: Boolean(stored.sound), felt: stored.felt || 'green', back: stored.back || 'blue' };
})();
const savePrefs = () => { try { localStorage.setItem('pk_prefs', JSON.stringify(prefs)); } catch (err) { /* приватный режим */ } };
const isPremium = () => Boolean(state.me?.premium?.active);
// Premium - только косметика (цвет сукна и рубашка карт); на игровые возможности он не влияет
const felt = () => (isPremium() && ['green', 'blue', 'burgundy'].includes(prefs.felt) ? prefs.felt : 'green');
const cardBack = () => (isPremium() && ['blue', 'red', 'black'].includes(prefs.back) ? prefs.back : 'blue');

/* Звуки: короткие сигналы WebAudio (файлов нет, ничего не скачивается). По умолчанию выключены. */
let audioCtx = null;
function sfx(kind) {
  if (!prefs.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const tones = { turn: [[660, 0.09], [880, 0.12]], chip: [[300, 0.05]], deal: [[220, 0.04]], win: [[523, 0.1], [659, 0.1], [784, 0.16]] }[kind] || [];
    let at = audioCtx.currentTime;
    tones.forEach(([freq, dur]) => {
      const osc = audioCtx.createOscillator(); const gain = audioCtx.createGain();
      osc.frequency.value = freq; osc.type = 'sine'; gain.gain.setValueAtTime(0.08, at); gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      osc.connect(gain); gain.connect(audioCtx.destination); osc.start(at); osc.stop(at + dur); at += dur * 0.9;
    });
  } catch (err) { /* звук недоступен - игра продолжается без него */ }
}
const motionOff = () => prefs.lessMotion || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/* ------------------------------------------------------------------ карты */

const RANK_CHARS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUIT_CHARS = ['♠', '♥', '♦', '♣'];
const cardName = (c) => `${POKER_TEXT[lang()].ranks[c % 13]}${lang() === 'en' ? ' of ' : ' '}${POKER_TEXT[lang()].suits[Math.floor(c / 13)]}`;

function cardHtml(c, cls = '') {
  if (c === null || c === undefined) return `<span class="pk-card back ${cls}" role="img" aria-label="${esc(t('hiddenCard'))}"></span>`;
  const suit = Math.floor(c / 13);
  return `<span class="pk-card s${suit} ${cls}" role="img" aria-label="${esc(cardName(c))}"><b>${RANK_CHARS[c % 13]}</b><i>${SUIT_CHARS[suit]}</i></span>`;
}

/* ------------------------------------------------------------------ лобби */

export function renderPoker(content, screen) {
  let alive = true;
  if (screen) screen.onClose = () => { alive = false; };
  content.innerHTML = '<div class="center-box" style="min-height:40vh"><div class="spinner"></div></div>';

  (async () => {
    let cfg;
    let hist = [];
    try {
      [cfg, hist] = await Promise.all([api.poker.config(), api.poker.history().then((r) => r.hands).catch(() => [])]);
    } catch (err) {
      content.innerHTML = `<div class="banner err"><span>${esc(err.message || t('error'))}</span></div>`;
      return;
    }
    if (!alive) return;
    syncBalance(cfg.balance);
    (cfg.notices || []).forEach((n) => {
      if (n.type === 'restart') toast(`${t('restartNotice')}: ${fmtNum(n.credited)}`, 6000);
      else if (n.type === 'closed') toast(`${t('tableClosed')}: +${fmtNum(n.credited)}`, 6000);
    });
    draw(content, cfg, hist);
  })();
}

function draw(content, cfg, hist) {
  const s = cfg.stats || {};
  content.innerHTML = `
    <div class="game-wrap pk-lobby">
      <div class="bal-bar"><span>💰 ${esc(t('balance'))}</span><b>${fmtNum(cfg.balance)}</b></div>
      ${(cfg.myTables || []).map((x) => `<button class="btn alt pk-resume" data-resume="${esc(x.tableId)}" data-code="${esc(x.code)}">♠️ ${esc(t('resume'))} · ${esc(x.code)} · ${x.sb}/${x.bb}</button>`).join('')}
      <button class="pk-big" id="pk-bots"><span>🤖</span><b>${esc(t('lobbyBots'))}</b><small>${esc(t('lobbyBotsDesc'))}</small></button>
      <button class="pk-big" id="pk-friends"><span>👥</span><b>${esc(t('lobbyFriends'))}</b><small>${esc(t('lobbyFriendsDesc'))}</small></button>
      <div class="card">
        <h3>${esc(t('joinByCode'))}</h3>
        <div class="row"><input id="pk-code" type="text" inputmode="text" autocapitalize="characters" maxlength="8" placeholder="${esc(t('codePlaceholder'))}" autocomplete="off"><button class="btn" id="pk-join" style="flex:none;width:auto;padding:0 18px">${esc(t('join'))}</button></div>
      </div>
      <div class="card">
        <h3>${esc(t('stats'))}</h3>
        <div class="pk-stats"><span><b>${fmtNum(s.hands || 0)}</b><small>${esc(t('hands'))}</small></span><span><b>${fmtNum(s.wins || 0)}</b><small>${esc(t('wins'))}</small></span>
          <span><b class="${(s.net || 0) >= 0 ? 'good' : 'bad'}">${(s.net || 0) > 0 ? '+' : ''}${fmtNum(s.net || 0)}</b><small>${esc(t('net'))}</small></span></div>
        ${s.best_hand ? `<p class="note">${esc(t('bestHand'))}: ${esc(t(`hand_${s.best_hand}`))} · ${esc(t('maxPot'))}: ${fmtNum(s.max_pot || 0)}</p>` : ''}
      </div>
      <div class="card"><h3>${esc(t('history'))}</h3>
        ${hist.length ? `<div class="list">${hist.map((h) => `<button class="pk-hist" data-hand="${esc(h.id)}"><span>${esc(h.blinds)}</span><span class="pk-mini">${h.hole.map((c) => cardHtml(c, 'sm')).join('')}</span><b class="${h.net >= 0 ? 'good' : 'bad'}">${h.net > 0 ? '+' : ''}${fmtNum(h.net)}</b></button>`).join('')}</div>` : `<p class="note">${esc(t('noHistory'))}</p>`}
      </div>
      <details class="card"><summary>${esc(t('rules'))}</summary>${rulesHtml()}</details>
      <div class="card"><h3>${esc(t('settings'))}</h3>
        <label class="switch-row"><span class="lab"><b>${esc(t('lessMotion'))}</b></span><input type="checkbox" id="pk-p-motion" ${prefs.lessMotion ? 'checked' : ''}></label>
        <label class="switch-row"><span class="lab"><b>${esc(t('fourColor'))}</b></span><input type="checkbox" id="pk-p-four" ${prefs.fourColor ? 'checked' : ''}></label>
        <label class="switch-row"><span class="lab"><b>${esc(t('notifyTurn'))}</b></span><input type="checkbox" id="pk-p-notify" ${cfg.prefs?.notifyTurn ? 'checked' : ''}></label>
        <label class="switch-row"><span class="lab"><b>${esc(t('sound'))}</b></span><input type="checkbox" id="pk-p-sound" ${prefs.sound ? 'checked' : ''}></label>
        <div class="param-group"><span class="plabel">${esc(t('feltColor'))}${isPremium() ? '' : ` · ${esc(t('premiumOnly'))}`}</span><div class="opts" role="group">${['green', 'blue', 'burgundy'].map((c) => `<button class="ch" data-felt="${c}" ${isPremium() ? '' : 'disabled'} aria-pressed="${felt() === c}">${esc(t(`felt_${c}`))}</button>`).join('')}</div></div>
        <div class="param-group"><span class="plabel">${esc(t('cardBack'))}${isPremium() ? '' : ` · ${esc(t('premiumOnly'))}`}</span><div class="opts" role="group">${['blue', 'red', 'black'].map((c) => `<button class="ch" data-back="${c}" ${isPremium() ? '' : 'disabled'} aria-pressed="${cardBack() === c}">${esc(t(`back_${c}`))}</button>`).join('')}</div></div>
      </div>
    </div>`;

  $$('[data-resume]', content).forEach((b) => { b.onclick = () => openTable(b.dataset.resume, b.dataset.code); });
  $('#pk-bots', content).onclick = () => openCreate(cfg, 'bots');
  $('#pk-friends', content).onclick = () => openCreate(cfg, 'friends');
  $('#pk-join', content).onclick = () => joinByCodeFlow($('#pk-code', content).value, cfg);
  $('#pk-code', content).addEventListener('keydown', (e) => { if (e.key === 'Enter') joinByCodeFlow(e.target.value, cfg); });
  $$('[data-hand]', content).forEach((b) => { b.onclick = () => showHand(b.dataset.hand); });
  $('#pk-p-motion', content).onchange = (e) => { prefs.lessMotion = e.target.checked; savePrefs(); };
  $('#pk-p-four', content).onchange = (e) => { prefs.fourColor = e.target.checked; savePrefs(); };
  $('#pk-p-sound', content).onchange = (e) => { prefs.sound = e.target.checked; savePrefs(); if (prefs.sound) sfx('turn'); };
  $$('[data-felt]', content).forEach((b) => { b.onclick = () => { prefs.felt = b.dataset.felt; savePrefs(); $$('[data-felt]', content).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }; });
  $$('[data-back]', content).forEach((b) => { b.onclick = () => { prefs.back = b.dataset.back; savePrefs(); $$('[data-back]', content).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }; });
  $('#pk-p-notify', content).onchange = (e) => { api.poker.prefs({ notifyTurn: e.target.checked }).catch((err) => toast(err.message)); };
}

function rulesHtml() {
  const names = ['royal_flush', 'straight_flush', 'quads', 'full_house', 'flush', 'straight', 'trips', 'two_pair', 'pair', 'high_card'];
  return `<p class="note">${esc(t('rulesText'))}</p><h4>${esc(t('rankOrder'))}</h4><ol class="pk-ranks">${names.map((n) => `<li>${esc(t(`hand_${n}`))}</li>`).join('')}</ol>`;
}

async function joinByCodeFlow(raw, cfg) {
  const code = String(raw || '').trim().toUpperCase();
  if (!code) return toast(t('invalidCode'));
  try {
    const info = await api.poker.table(code);
    if (info.alreadySeated) { openTable(info.tableId, info.code); return; }
    openBuyinSheet(info, cfg.balance);
  } catch (err) { toast(err.message || t('error')); }
}

export async function joinPokerInvite(code) {
  try {
    const info = await api.poker.table(code);
    if (info.alreadySeated) { openTable(info.tableId, info.code); return; }
    const cfg = await api.poker.config();
    openBuyinSheet(info, cfg.balance);
  } catch (err) { toast(err.message || t('error')); }
}

export function openPoker() { import('../games.js').then((m) => m.openGame('poker')); }

function openBuyinSheet(info, balance) {
  const start = Math.min(info.max, Math.max(info.min, Math.min(balance, info.min * 2)));
  openSheet(`
    <h3>${esc(t('title'))} · ${esc(info.code)}</h3>
    <p class="note">${esc(t('blinds'))}: ${info.sb}/${info.bb} · ${esc(t('seats'))}: ${info.seatsTaken}/${info.seatsTotal}</p>
    <label class="field"><span class="lab"><span>${esc(t('buyin'))} (${fmtNum(info.min)}-${fmtNum(info.max)})</span></span><input id="pk-buyin" type="number" inputmode="numeric" min="${info.min}" max="${info.max}" value="${start}"></label>
    <div class="row"><button class="btn" id="pk-join-ok">${esc(t('join'))}</button><button class="btn ghost" data-close-sheet>${esc(t('cancel'))}</button></div>`);
  $('#pk-join-ok', $('#sheet-pan')).onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const out = await api.poker.join(info.code, Math.floor(Number($('#pk-buyin', $('#sheet-pan')).value)));
      syncBalance(out.balance);
      closeSheet();
      openTable(out.tableId, info.code);
    } catch (err) { toast(err.message || t('error')); btn.disabled = false; }
  };
}

function openCreate(cfg, mode) {
  let level = cfg.levels[Math.min(1, cfg.levels.length - 1)];
  let seats = mode === 'bots' ? 4 : 4;
  let turn = cfg.defaultTurnSeconds;
  let botLevel = 'medium';
  let bots = mode === 'bots' ? seats - 1 : 0;
  let buyin = Math.min(level.max, Math.max(level.min, Math.min(cfg.balance, level.min * 2)));

  const html = () => `
    <h3>${esc(mode === 'bots' ? t('lobbyBots') : t('lobbyFriends'))}</h3>
    <div class="param-group"><span class="plabel">${esc(t('blinds'))}</span><div class="opts" role="group">${cfg.levels.map((l, i) => `<button class="ch" data-level="${i}" aria-pressed="${l === level}">${l.sb}/${l.bb}</button>`).join('')}</div></div>
    <label class="field"><span class="lab"><span>${esc(t('buyin'))} (${fmtNum(level.min)}-${fmtNum(level.max)})</span></span><input id="pk-c-buyin" type="number" inputmode="numeric" min="${level.min}" max="${level.max}" value="${buyin}"></label>
    <div class="param-group"><span class="plabel">${esc(t('seats'))}</span><div class="opts" role="group">${Array.from({ length: cfg.maxSeats - 1 }, (_, i) => i + 2).map((n) => `<button class="ch" data-seats="${n}" aria-pressed="${n === seats}">${n}</button>`).join('')}</div></div>
    ${mode === 'friends' ? `<div class="param-group"><span class="plabel">${esc(t('botCount'))}</span><div class="opts" role="group">${Array.from({ length: Math.max(1, seats - 1) }, (_, i) => i).map((n) => `<button class="ch" data-bots="${n}" aria-pressed="${n === bots}">${n}</button>`).join('')}</div></div>` : ''}
    ${mode === 'bots' || bots > 0 ? `<div class="param-group"><span class="plabel">${esc(t('botLevel'))}</span><div class="opts" role="group">${['easy', 'medium', 'hard'].map((l) => `<button class="ch" data-botlevel="${l}" aria-pressed="${l === botLevel}">${esc(t(l))}</button>`).join('')}</div></div>` : ''}
    <div class="param-group"><span class="plabel">${esc(t('turnTime'))}</span><div class="opts" role="group">${cfg.turnSeconds.map((s) => `<button class="ch" data-turn="${s}" aria-pressed="${s === turn}">${s}</button>`).join('')}</div></div>
    <div class="row"><button class="btn" id="pk-c-ok">${esc(t('create'))}</button><button class="btn ghost" data-close-sheet>${esc(t('cancel'))}</button></div>`;

  const bind = () => {
    const pan = $('#sheet-pan');
    $$('[data-level]', pan).forEach((b) => { b.onclick = () => { level = cfg.levels[Number(b.dataset.level)]; buyin = Math.min(level.max, Math.max(level.min, buyin)); paint(); }; });
    $$('[data-seats]', pan).forEach((b) => { b.onclick = () => { seats = Number(b.dataset.seats); bots = mode === 'bots' ? seats - 1 : Math.min(bots, seats - 2); paint(); }; });
    $$('[data-bots]', pan).forEach((b) => { b.onclick = () => { bots = Number(b.dataset.bots); paint(); }; });
    $$('[data-botlevel]', pan).forEach((b) => { b.onclick = () => { botLevel = b.dataset.botlevel; paint(); }; });
    $$('[data-turn]', pan).forEach((b) => { b.onclick = () => { turn = Number(b.dataset.turn); paint(); }; });
    $('#pk-c-buyin', pan).oninput = (e) => { buyin = Math.floor(Number(e.target.value)); };
    $('#pk-c-ok', pan).onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const out = await api.poker.create({ mode, sb: level.sb, bb: level.bb, buyin, seats, turnSeconds: turn, botCount: bots, botLevel });
        syncBalance(out.balance);
        closeSheet();
        openTable(out.tableId, out.code, out.link);
      } catch (err) { toast(err.message || t('error')); btn.disabled = false; }
    };
  };
  const paint = () => { const pan = $('#sheet-pan'); const keep = $('#pk-c-buyin', pan)?.value; pan.innerHTML = html(); if (keep) $('#pk-c-buyin', pan).value = buyin; bind(); };
  openSheet(html());
  bind();
}

async function showHand(id) {
  try {
    const h = await api.poker.hand(id);
    openSheet(`
      <h3>${esc(t('handHistory'))} #${h.handNo}</h3>
      <p class="note">${esc(t('board'))}</p><div class="pk-mini">${(h.board || []).map((c) => cardHtml(c, 'sm')).join('')}</div>
      ${h.players.map((p) => `<div class="pk-hp"><b>${p.you ? esc(t('you')) : (p.bot ? '🤖' : '👤')} #${p.seat + 1}</b><span class="pk-mini">${p.hole ? p.hole.map((c) => cardHtml(c, 'sm')).join('') : '🂠 🂠'}</span>${p.hand ? `<small>${esc(t(`hand_${p.hand}`))}</small>` : ''}<b class="${p.won - p.invested >= 0 ? 'good' : 'bad'}">${p.won - p.invested > 0 ? '+' : ''}${fmtNum(p.won - p.invested)}</b></div>`).join('')}
      <button class="btn ghost" data-close-sheet>${esc(t('cancel'))}</button>`);
  } catch (err) { toast(err.message || t('error')); }
}

/* ------------------------------------------------------------------ стол */

function openTable(tableId, code, link) {
  navigate(() => pushScreen(`${t('title')} · ${code}`, (content, screen) => renderTable(content, screen, tableId, code, link)));
}

const SEAT_POS = {
  2: [[50, 86], [50, 10]],
  3: [[50, 86], [16, 24], [84, 24]],
  4: [[50, 86], [15, 52], [50, 10], [85, 52]],
  5: [[50, 88], [14, 66], [24, 16], [76, 16], [86, 66]],
  6: [[50, 88], [14, 70], [14, 27], [50, 8], [86, 27], [86, 70]],
};

function renderTable(content, screen, tableId, code, link) {
  let snap = null;
  let status = 'connecting';
  let pending = false;
  let offset = 0;
  let raising = false;
  let raiseTo = 0;
  let timerRaf = 0;
  let warned = '';
  let alive = true;
  const labels = new Map(); // seat -> { text, until }
  const floats = [];

  let attempts = 0;
  let joinError = '';
  let slowTimer = 0;

  // Раньше ответ на poker.join никто не читал: если стол уже закрыт (после перезапуска сервера) или игрок за ним не сидит,
  // экран навсегда оставался на спиннере. Теперь отказ показывается, а недоступный стол закрывается.
  async function join() {
    const ack = await sock.request('poker.join', { tableId });
    if (!alive || ack.ok) return;
    if (ack.code === 'not_found' || ack.code === 'not_seated') {
      toast(ack.error || t('error'), 4000);
      popScreen();
      return;
    }
    joinError = ack.error || t('error');
    paint();
  }

  const sock = createSocket({
    onStatus: (s, detail) => {
      status = s;
      attempts = detail?.attempt || 0;
      if (s === 'online') { joinError = ''; join(); }
      paint();
    },
    onMessage: onMessage,
  });
  // Если стол не открылся за 10 секунд, показываем причину и кнопку «Повторить» вместо бесконечного спиннера.
  slowTimer = setTimeout(() => { if (alive && !snap) paint(); }, 10000);
  screen.onClose = () => { alive = false; clearTimeout(slowTimer); sock.close(); cancelAnimationFrame(timerRaf); };

  function onMessage(msg) {
    if (!alive) return;
    if (msg.t === 'poker.snapshot') {
      const wasMyTurn = snap?.turn && snap.me && snap.turn.seat === snap.me.seat && snap.turn.seq === snap.turn?.seq;
      snap = msg; offset = msg.serverNow - Date.now(); pending = false;
      if (snap.turn && snap.me && snap.turn.seat === snap.me.seat && warned !== `${snap.handId}:${snap.turn.seq}`) { warned = `${snap.handId}:${snap.turn.seq}`; haptic('medium'); sfx('turn'); raising = false; raiseTo = snap.me.legal?.minTo || 0; }
      void wasMyTurn;
      paint();
      return;
    }
    if (msg.t === 'poker.action_applied') {
      const e = msg.event;
      const word = { fold: t('fold'), check: t('check'), call: t('call'), bet: t('bet'), raise: t('raise'), allin: t('allIn') }[e.action] || e.action;
      sfx(e.chips ? 'chip' : 'deal');
      labels.set(e.seat, { text: `${word}${e.chips ? ` ${fmtNum(e.chips)}` : ''}`, until: Date.now() + 1800 });
      return;
    }
    if (msg.t === 'poker.payout' && msg.event?.result?.payouts && snap?.me && msg.event.result.payouts[snap.me.seat]) sfx('win');
    if (msg.t === 'poker.react') { floats.push({ seat: msg.seat, emoji: msg.emoji, until: Date.now() + 1800 }); paint(); return; }
    if (msg.t === 'poker.left') { toast(`${t('credited')}: ${fmtNum(msg.credited)}`); popScreen(); return; }
    if (msg.t === 'poker.table_closed') { toast(`${t('tableClosed')} · ${t('credited')}: ${fmtNum(msg.credited || 0)}`, 5000); popScreen(); }
  }

  const isMyTurn = () => Boolean(snap?.turn && snap.me && snap.turn.seat === snap.me.seat && snap.me.legal);

  function seatHtml(s, idx, count, mySeat) {
    const rel = (s.seat - mySeat + count) % count;
    const [x, y] = (SEAT_POS[count] || SEAT_POS[6])[rel];
    const acting = snap.turn && snap.turn.seat === s.seat;
    const label = labels.get(s.seat);
    const win = snap.result && snap.result.payouts[s.seat];
    const tags = [
      s.seat === snap.button ? `<em class="tag d" title="${esc(t('dealer'))}">D</em>` : '',
      s.seat === snap.sb ? `<em class="tag">${esc(t('sbTag'))}</em>` : '', s.seat === snap.bb ? `<em class="tag">${esc(t('bbTag'))}</em>` : '',
    ].join('');
    const stateText = s.folded ? t('folded') : s.allIn ? t('allInTag') : s.status === 'sit_out' ? t('sittingOut') : s.status === 'leaving' ? t('leaving') : (!s.connected ? t('offline') : '');
    const hl = snap.result?.showdown && snap.result.hands[s.seat] ? new Set(snap.result.hands[s.seat].best) : null;
    return `
      <div class="pk-seat ${s.me ? 'me' : ''} ${acting ? 'acting' : ''} ${s.folded ? 'folded' : ''} ${win ? 'win' : ''}" style="left:${x}%;top:${y}%" data-seat="${s.seat}">
        <div class="pk-cards">${s.hole.map((c) => cardHtml(c, `${s.me ? 'md' : 'sm'} ${hl && c !== null && !hl.has(c) ? 'dim' : ''}`)).join('')}</div>
        <div class="pk-plate"><span class="pk-av">${s.kind === 'bot' ? '🤖' : esc(([...(s.name || '?')][0] || '?').toUpperCase())}</span>
          <span class="pk-nm"><b>${esc(s.me ? `${s.name} (${t('you')})` : s.name)}</b><small>${fmtNum(s.stack)}${stateText ? ` · ${esc(stateText)}` : ''}</small></span>${tags}</div>
        ${acting ? '<div class="pk-timer"><i id="pk-timer-bar"></i></div>' : ''}
        ${s.bet ? `<div class="pk-bet">${fmtNum(s.bet)}</div>` : ''}
        ${label && label.until > Date.now() ? `<div class="pk-say">${esc(label.text)}</div>` : ''}
        ${win ? `<div class="pk-won">+${fmtNum(win)}</div>` : ''}
        ${floats.filter((f) => f.seat === s.seat && f.until > Date.now()).map((f) => `<div class="pk-react">${esc(f.emoji)}</div>`).join('')}
      </div>`;
  }

  function actionHtml() {
    const me = snap.me;
    if (!me) return `<p class="note">${esc(t('noSeat'))}</p>`;
    const la = me.legal;
    const offline = status !== 'online';
    const dis = offline || pending ? 'disabled' : '';
    if (isMyTurn()) {
      if (raising && (la.canBet || la.canRaise)) {
        const to = Math.min(la.maxTo, Math.max(la.minTo, raiseTo || la.minTo));
        const potNow = snap.pot;
        const frac = (f) => Math.min(la.maxTo, Math.max(la.minTo, la.currentBet === 0 ? Math.round(potNow * f) : la.currentBet + Math.round((potNow + la.callAmount) * f)));
        return `
          <div class="pk-raise">
            <div class="pk-quick"><button class="ch" data-quick="${la.minTo}">${esc(t('minBtn'))}</button><button class="ch" data-quick="${frac(0.5)}">${esc(t('half'))}</button><button class="ch" data-quick="${frac(0.75)}">${esc(t('threeQ'))}</button><button class="ch" data-quick="${frac(1)}">${esc(t('pot'))}</button><button class="ch" data-quick="${la.maxTo}">${esc(t('allIn'))}</button></div>
            <input type="range" id="pk-slider" min="${la.minTo}" max="${la.maxTo}" step="1" value="${to}" aria-label="${esc(la.canBet ? t('betTo') : t('raiseTo'))}">
            <div class="row"><button class="btn ghost" id="pk-r-cancel" style="flex:none;width:auto;padding:0 16px">${esc(t('cancel'))}</button>
              <button class="btn" id="pk-r-ok" ${dis}>${esc(to >= la.maxTo ? t('allIn') : la.canBet ? t('betTo') : t('raiseTo'))} <b id="pk-r-val">${fmtNum(to)}</b></button></div>
          </div>`;
      }
      return `
        <div class="pk-actions">
          <button class="btn pk-fold" id="pk-fold" ${dis}>${esc(t('fold'))}</button>
          ${la.canCheck ? `<button class="btn" id="pk-check" ${dis}>${esc(t('check'))}</button>` : `<button class="btn" id="pk-call" ${dis}>${esc(t('call'))} ${fmtNum(la.callAmount)}</button>`}
          ${la.canBet || la.canRaise ? `<button class="btn alt" id="pk-raise" ${dis}>${esc(la.canBet ? t('bet') : t('raise'))}</button>` : (la.canAllIn ? `<button class="btn alt" id="pk-allin" ${dis}>${esc(t('allIn'))}</button>` : '')}
        </div>`;
    }
    let msg = t('waitingPlayers');
    if (snap.turn) { const who = snap.seats[snap.turn.seat]; msg = `${t('waitingTurn')} ${who ? who.name : ''}`; } else if (snap.phase === 'between') msg = t('nextHand');
    else if (snap.phase === 'playing') msg = '';
    return `<p class="pk-status" role="status" aria-live="polite">${esc(msg)}</p>
      <div class="row pk-misc">
        ${me.stack === 0 || snap.phase === 'between' || snap.phase === 'idle' ? `<button class="btn alt small" id="pk-rebuy">${esc(t('rebuy'))}</button>` : ''}
        <button class="btn ghost small" id="pk-sit">${esc(me.sitOut ? t('sitIn') : t('sitOut'))}</button>
      </div>`;
  }

  function resultHtml() {
    const r = snap.result;
    if (!r) return '';
    const winners = Object.entries(r.payouts).map(([seat, amount]) => ({ seat: Number(seat), amount }));
    const lines = winners.map((w) => {
      const s = snap.seats[w.seat];
      const h = r.hands[w.seat];
      return `${esc(s?.name || '?')}: +${fmtNum(w.amount)}${h ? ` · ${esc(t(`hand_${h.name}`))}` : ''}`;
    });
    const head = r.showdown ? (winners.length > 1 ? t('split') : t('winner')) : t('foldWin');
    return `<div class="pk-result" role="status" aria-live="polite"><b>${esc(head)}</b>${lines.map((l) => `<span>${l}</span>`).join('')}${r.uncalled ? `<small>${esc(t('refund'))}: ${fmtNum(r.uncalled.amount)}</small>` : ''}</div>`;
  }

  // Экран собирается из независимых секций: DOM секции заменяется, только если изменился её HTML.
  // Иначе кнопки действий «мигали» бы при каждом снимке и клик мог попасть в уже удалённый элемент.
  let built = false;
  const last = {};
  function section(id, html, bindFn) {
    if (last[id] === html) return;
    const el = $(`#${id}`, content);
    if (!el) return;
    last[id] = html;
    el.innerHTML = html;
    bindFn?.(el);
  }

  function paint() {
    if (!alive || !content.isConnected) return;
    if (!snap) {
      built = false;
      const stuck = status !== 'online' && attempts >= 2; // сокет так и не открылся
      const note = joinError || (stuck ? t('noServerLink') : '');
      content.innerHTML = `<div class="center-box" style="min-height:50vh"><div class="spinner"></div><p>${esc(t(status === 'reconnecting' ? 'reconnecting' : 'connecting'))}${attempts > 1 ? ` (${attempts})` : ''}</p>${note ? `<p class="note">${esc(note)}</p><button class="btn small" id="pk-retry" style="max-width:220px">${esc(t('retry'))}</button>` : ''}</div>`;
      const retry = $('#pk-retry', content);
      if (retry) retry.onclick = () => { joinError = ''; if (sock.isReady()) join(); else sock.reconnectNow(); paint(); };
      return;
    }
    if (!built) {
      content.innerHTML = '<div class="pk-root" id="pk-root"><div id="pk-s-banner"></div><div class="pk-top" id="pk-s-top"></div><div class="pk-table" id="pk-s-table"></div><div class="pk-react-row" id="pk-s-react"></div><div class="pk-bar" id="pk-s-bar"></div></div>';
      Object.keys(last).forEach((k) => delete last[k]);
      built = true;
    }
    const root = $('#pk-root', content);
    root.className = `pk-root ${prefs.fourColor ? 'four' : ''} ${motionOff() ? 'calm' : ''} felt-${felt()} back-${cardBack()}`;
    const count = snap.cfg.maxSeats;
    const mySeat = snap.me ? snap.me.seat : 0;
    const bannerKey = status === 'replaced' ? 'replaced' : status !== 'online' ? 'reconnecting' : '';
    const hl = snap.result?.showdown ? new Set(Object.values(snap.result.hands).flatMap((h) => h.best)) : null;

    section('pk-s-banner', bannerKey ? `<div class="pk-banner">${esc(t(bannerKey))}</div>` : '');
    section('pk-s-top', `<span>${esc(t('handNo'))} ${snap.handNo} · ${snap.cfg.sb}/${snap.cfg.bb}</span>
      <span class="pk-top-btns">${snap.mode === 'friends' ? `<button class="ch" id="pk-invite">${esc(t('invite'))}</button>` : ''}<button class="ch" id="pk-leave">${esc(t('leave'))}</button></span>`, bindTop);
    section('pk-s-table', `
      <div class="pk-felt"></div>
      <div class="pk-center">
        <div class="pk-board">${Array.from({ length: 5 }, (_, i) => (snap.board[i] !== undefined ? cardHtml(snap.board[i], `${hl && !hl.has(snap.board[i]) ? 'dim' : ''}`) : '<span class="pk-card empty"></span>')).join('')}</div>
        <div class="pk-pot">${esc(t('potLabel'))}: <b>${fmtNum(snap.pot)}</b>${snap.pots.length > 1 && snap.seats.some((x) => x && x.allIn) ? snap.pots.map((p, i) => `<small>${i ? esc(t('sidePot')) : esc(t('potLabel'))} ${fmtNum(p.amount)}</small>`).join('') : ''}</div>
        ${resultHtml()}
      </div>
      ${snap.seats.filter(Boolean).map((s, i) => seatHtml(s, i, count, mySeat)).join('')}`);
    section('pk-s-react', ['👍', '😂', '😮', '😡', '👏', '🤔'].map((e) => `<button class="ch" data-react="${e}" aria-label="${e}">${e}</button>`).join(''), bindReact);
    section('pk-s-bar', actionHtml(), bindBar);
    runTimer();
  }

  function act(type, amount) {
    if (pending || status !== 'online') return;
    pending = true;
    haptic('light');
    const turn = snap.turn;
    sock.request('poker.action', { tableId, handId: snap.handId, seq: turn.seq, actionId: `${snap.handId}-${turn.seq}-${Math.random().toString(36).slice(2, 8)}`, type, amount }).then((ack) => {
      if (!ack.ok && ack.code !== 'stale' && ack.code !== 'not_your_turn') toast(ack.error || t('error'));
      if (!ack.ok) { pending = false; paint(); }
    });
    paint();
  }

  function bindTop(el) {
    $('#pk-invite', el)?.addEventListener('click', () => {
      if (link) openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(`♠️ ${t('title')} · ${code}`)}`);
      else copyText(code).then(() => toast(t('copyLink')));
    });
    $('#pk-leave', el)?.addEventListener('click', async () => {
      const ok = await confirmSheet({ title: t('leave'), text: t('leaveConfirm'), confirmLabel: t('leaveYes'), danger: true });
      if (ok) sock.request('poker.leave', { tableId }).then((a) => { if (!a.ok) toast(a.error || t('error')); else if (a.leaving) toast(t('leaving')); });
    });
  }
  function bindReact(el) {
    $$('[data-react]', el).forEach((b) => { b.onclick = () => sock.send({ t: 'poker.react', tableId, emoji: b.dataset.react }); });
  }
  function bindBar(el) {
    const q = (sel) => $(sel, el);
    q('#pk-fold')?.addEventListener('click', () => act('fold'));
    q('#pk-check')?.addEventListener('click', () => act('check'));
    q('#pk-call')?.addEventListener('click', () => act('call'));
    q('#pk-allin')?.addEventListener('click', () => act('allin'));
    q('#pk-raise')?.addEventListener('click', () => { raising = true; raiseTo = snap.me.legal.minTo; paint(); });
    q('#pk-r-cancel')?.addEventListener('click', () => { raising = false; paint(); });
    q('#pk-r-ok')?.addEventListener('click', () => { const la = snap.me.legal; const to = Math.min(la.maxTo, Math.max(la.minTo, raiseTo)); raising = false; act(to >= la.maxTo ? 'allin' : la.canBet ? 'bet' : 'raise', to); });
    const slider = q('#pk-slider');
    if (slider) slider.oninput = () => { raiseTo = Number(slider.value); const v = q('#pk-r-val'); if (v) v.textContent = fmtNum(raiseTo); };
    $$('[data-quick]', el).forEach((b) => { b.onclick = () => { raiseTo = Number(b.dataset.quick); paint(); }; });
    q('#pk-sit')?.addEventListener('click', () => sock.request(snap.me.sitOut ? 'poker.sit_in' : 'poker.sit_out', { tableId }));
    q('#pk-rebuy')?.addEventListener('click', openRebuy);
  }

  function openRebuy() {
    const room = snap.maxBuyin - snap.me.stack;
    openSheet(`<h3>${esc(t('rebuy'))}</h3><label class="field"><span class="lab"><span>${esc(t('rebuyAmount'))} (1-${fmtNum(room)})</span></span><input id="pk-rb" type="number" inputmode="numeric" min="1" max="${room}" value="${Math.min(room, snap.minBuyin)}"></label>
      <div class="row"><button class="btn" id="pk-rb-ok">${esc(t('confirm'))}</button><button class="btn ghost" data-close-sheet>${esc(t('cancel'))}</button></div>`);
    $('#pk-rb-ok', $('#sheet-pan')).onclick = async () => {
      const ack = await sock.request('poker.rebuy', { tableId, amount: Math.floor(Number($('#pk-rb', $('#sheet-pan')).value)) });
      if (!ack.ok) toast(ack.error || t('error')); else closeSheet();
    };
  }

  /** Полоса таймера хода: считает по серверному дедлайну, меняет цвет в последние 5 с. */
  function runTimer() {
    cancelAnimationFrame(timerRaf);
    const bar = $('#pk-timer-bar', content);
    if (!bar || !snap.turn) return;
    const total = snap.cfg.turnSeconds * 1000;
    const tick = () => {
      if (!alive || !bar.isConnected) return;
      const left = Math.max(0, snap.turn.deadline - (Date.now() + offset));
      bar.style.width = `${Math.min(100, (left / total) * 100)}%`;
      bar.classList.toggle('low', left < 5000);
      if (left > 0) timerRaf = requestAnimationFrame(tick);
    };
    tick();
  }

  // периодическая перерисовка: подписи действий и реакции гаснут сами
  const gc = setInterval(() => {
    if (!alive) { clearInterval(gc); return; }
    const now = Date.now();
    const before = floats.length;
    for (let i = floats.length - 1; i >= 0; i -= 1) if (floats[i].until < now) floats.splice(i, 1);
    const hadLabels = [...labels.values()].some((l) => l.until < now && l.until > now - 800);
    if (before !== floats.length || hadLabels) paint();
  }, 700);

  paint();
}
