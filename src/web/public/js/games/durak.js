import { api } from '../api.js';
import { $, $$, esc, copyText } from '../util.js';
import { toast, pushScreen, popScreen, navigate } from '../ui.js';
import { haptic, openTelegramLink } from '../tg.js';
import { confetti, playClass, reducedMotion } from './fx.js';
import { syncBalance, stakeChips, stakeLabel, deltaHtml, bindStakeInput, STAKE_PRESETS, stakeInputHtml } from './bet.js';

/* Дурак подкидной (36 карт): игра с друзьями по ссылке-приглашению либо с ботами.
   Все правила и колода - на сервере (web/durak). Здесь только отрисовка и отправка ходов;
   изменения приходят долгим опросом, поэтому экран обновляется сразу, как кто-то сходил. */

const RANK = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const rankLabel = (r) => RANK[r] || String(r);
const isRed = (s) => s === '♥' || s === '♦';
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const EVENT_VERB = { attack: 'кладёт', defend: 'бьёт', take: 'берёт карты', pass: 'пас' };

const face = (c, extra = '', attrs = '', trump = null) =>
  `<button type="button" class="dcard ${isRed(c.s) ? 'red' : ''} ${trump && c.s === trump ? 'trump' : ''} ${extra}" ${attrs}><b>${rankLabel(c.r)}</b><i>${c.s}</i></button>`;
const back = (extra = '') => `<span class="dcard back ${extra}"></span>`;
const initial = (name) => esc(((name || '?').trim()[0] || '?').toUpperCase());

/* =================================================================== меню */

export function renderDurakMenu(content, screen) {
  const opt = { bots: 1, max: 2, turnSec: 60, bet: 0 };
  let active = true;
  screen.onClose = () => { active = false; };

  const chips = (key, values, labelFn) => `<div class="opts" role="group">${values.map((v) => `<button class="ch" data-opt="${key}" data-v="${v}" aria-pressed="${opt[key] === v}">${labelFn(v)}</button>`).join('')}</div>`;

  const draw = (resume) => {
    content.innerHTML = `
      <div class="game-wrap durak-menu">
        <div class="durak-hero"><span>🃏</span><p>Дурак подкидной, 36 карт. Играйте с друзьями по ссылке или с ботами.</p></div>
        ${resume ? `<button class="resume-card" id="d-resume"><span class="gr"><b>Продолжить игру</b><small>Комната ${esc(resume.code)} · ${resume.status === 'playing' ? 'партия идёт' : resume.status === 'lobby' ? 'ждём игроков' : 'партия окончена'}</small></span>${'→'}</button>` : ''}

        <h2>Быстрая игра</h2>
        <div class="param-group"><span class="plabel">Соперников-ботов</span>${chips('bots', [1, 2, 3], (v) => v)}</div>
        <button class="btn" id="d-solo">🤖 Играть с ботами</button>

        <h2>С друзьями</h2>
        <div class="param-group"><span class="plabel">Игроков в комнате</span>${chips('max', [2, 3, 4], (v) => v)}</div>
        <div class="param-group"><span class="plabel">Время на ход</span>${chips('turnSec', [30, 60, 90], (v) => `${v} с`)}</div>
        <div class="param-group"><span class="plabel">Ставка с каждого (баланс игры)</span>${stakeChips('bet', opt.bet)}</div>
        <button class="btn alt" id="d-create">👥 Создать комнату и пригласить</button>

        <h2>Есть код?</h2>
        <div class="row guess-form">
          <input id="d-code" type="text" maxlength="8" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="Код комнаты">
          <button class="btn" id="d-join" style="width:auto;flex:none;padding:0 22px">Войти</button>
        </div>
      </div>`;

    $$('[data-opt]', content).forEach((b) => {
      b.onclick = () => {
        opt[b.dataset.opt] = Number(b.dataset.v);
        $$(`[data-opt="${b.dataset.opt}"]`, content).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      };
    });
    bindStakeInput(content, (n) => { opt.bet = n; });
    if (resume) $('#d-resume', content).onclick = () => openDurakRoom(resume.code);

    const guard = async (btn, fn) => {
      if (btn.disabled) return;
      btn.disabled = true;
      try { await fn(); } catch (err) { toast(err.message || 'Не удалось выполнить'); }
      if (active) btn.disabled = false;
    };
    $('#d-solo', content).onclick = (e) => guard(e.currentTarget, async () => { const res = await api.durak.solo(opt.bots, opt.turnSec); openDurakRoom(res.room.code); });
    $('#d-create', content).onclick = (e) => guard(e.currentTarget, async () => { const res = await api.durak.create({ max: opt.max, turnSec: opt.turnSec, bet: opt.bet }); openDurakRoom(res.room.code); });
    const join = (e) => guard(e.currentTarget || $('#d-join', content), async () => {
      const code = $('#d-code', content).value.trim().toUpperCase();
      if (!/^[A-Z0-9]{4,8}$/.test(code)) { toast('Введите код комнаты'); return; }
      await api.durak.join(code);
      openDurakRoom(code);
    });
    $('#d-join', content).onclick = join;
    $('#d-code', content).addEventListener('keydown', (e) => { if (e.key === 'Enter') join({ currentTarget: $('#d-join', content) }); });
  };

  draw(null);
  api.durak.mine().then((res) => { if (active && res.room) draw(res.room); }).catch(() => { /* без кнопки "продолжить" */ });
}

/** Вход по ссылке-приглашению (startapp=durak_КОД): присоединяемся и открываем комнату. */
export async function joinByInvite(code) {
  try {
    await api.durak.join(code);
    openDurakRoom(code);
  } catch (err) {
    toast(err.message || 'Не удалось войти в комнату', 4000);
  }
}

export function openDurakRoom(code) {
  navigate(() => pushScreen(`Дурак · ${code}`, (content, screen) => renderRoom(content, screen, code)));
}

/* ================================================================= комната */

function renderRoom(content, screen, code) {
  const S = { version: 0, data: null, skew: 0, selected: null, busy: false, seenHand: new Set(), seenTable: new Set(), lastBout: 0, offline: false, closed: false, celebrated: false };
  const controller = new AbortController();
  let active = true;
  let tick = null;

  screen.onClose = () => { active = false; controller.abort(); clearInterval(tick); };
  content.innerHTML = '<div class="center-box" style="min-height:40vh"><div class="spinner"></div><p>Входим в комнату…</p></div>';

  const room = () => S.data?.room;
  const game = () => S.data?.game;

  /* ---------------------------------------------------------- действия */

  const apply = (payload) => {
    if (!payload || payload.version === undefined || payload.version < S.version) return;
    const changed = payload.version !== S.version || !S.data;
    S.version = payload.version;
    S.data = payload;
    syncBalance(payload.balance);
    S.skew = (payload.game?.serverTime ?? Date.now()) - Date.now();
    if (changed) render();
  };

  const call = async (fn) => {
    if (S.busy) return;
    S.busy = true;
    try { apply(await fn()); } catch (err) { toast(err.message || 'Ошибка'); haptic('warning'); }
    S.busy = false;
  };

  const sendAction = (action) => call(() => api.durak.action(code, action));

  const leaveRoom = async () => {
    try { await api.durak.leave(code); } catch (err) { /* уже вышли */ }
    popScreen();
  };

  const loop = async () => {
    let failures = 0;
    while (active) {
      try {
        const data = await api.durak.poll(code, S.data ? S.version : undefined, controller.signal);
        if (!active) return;
        if (data.closed) { showClosed('Комната закрыта.'); return; }
        failures = 0;
        if (S.offline) { S.offline = false; $('#d-offline', content)?.remove(); }
        if (data.room.mySeat < 0) { showClosed('Вас убрали из комнаты.'); return; }
        apply(data);
      } catch (err) {
        if (!active || err.code === 'aborted') return;
        if (err.status === 404 || err.status === 403) { showClosed(err.status === 404 ? 'Комната не найдена или уже закрыта.' : 'Вы не участник этой комнаты.'); return; }
        failures += 1;
        if (!S.offline) { S.offline = true; content.insertAdjacentHTML('afterbegin', '<div class="banner err" id="d-offline">Нет связи, переподключаемся…</div>'); }
        // eslint-disable-next-line no-await-in-loop
        await wait(Math.min(5000, 700 * failures));
      }
    }
  };

  const showClosed = (text) => {
    S.closed = true;
    clearInterval(tick);
    content.innerHTML = `<div class="center-box"><div class="big">🚪</div><h3>${esc(text)}</h3><button class="btn" id="d-out" style="max-width:240px">В меню</button></div>`;
    $('#d-out', content).onclick = () => popScreen();
  };

  /* ------------------------------------------------------------- лобби */

  const seatHtml = (s, i, r) => `
    <div class="seat ${s.you ? 'me' : ''}">
      <span class="avatar sm" style="--s:40px"><i>${s.bot ? '🤖' : initial(s.name)}</i></span>
      <span class="gr"><b>${esc(s.name)}</b><small>${[s.host ? 'хозяин' : '', s.you ? 'вы' : '', s.bot ? 'бот' : (s.online ? '' : 'не в сети')].filter(Boolean).join(' · ') || '&nbsp;'}</small></span>
      ${r.isHost && i > 0 ? `<button class="seat-x" data-kick="${i}" aria-label="Убрать из комнаты">✕</button>` : ''}
    </div>`;

  const renderLobby = () => {
    const r = room();
    const empties = Array.from({ length: Math.max(0, r.max - r.seats.length) }, () => '<div class="seat empty"><span class="avatar sm" style="--s:40px"><i>＋</i></span><span class="gr"><b>Свободное место</b><small>ждём игрока по ссылке</small></span></div>').join('');
    const chip = (key, v, label, disabled = false) => `<button class="ch" data-cfg="${key}" data-v="${v}" aria-pressed="${(key === 'max' ? r.max : key === 'bet' ? (r.bet || 0) : r.turnSec) === v}" ${disabled ? 'disabled' : ''}>${label}</button>`;
    content.innerHTML = `
      <div class="game-wrap durak-lobby">
        <div class="room-code"><small>Код комнаты</small><b>${esc(r.code)}</b></div>
        <div class="row">
          <button class="btn" id="d-invite">📨 Пригласить в Telegram</button>
          <button class="btn alt" id="d-copy" style="flex:none;width:auto;padding:0 16px" aria-label="Скопировать ссылку">🔗</button>
        </div>
        <div class="seats">${r.seats.map((s, i) => seatHtml(s, i, r)).join('')}${empties}</div>
        ${!r.isHost && r.bet ? `<div class="banner">Ставка: ${stakeLabel(r.bet)} 💰 с каждого игрока</div>` : ''}
        ${r.isHost ? `
          <div class="param-group"><span class="plabel">Игроков</span><div class="opts">${[2, 3, 4].map((v) => chip('max', v, v, v < r.seats.length)).join('')}</div></div>
          <div class="param-group"><span class="plabel">Время на ход</span><div class="opts">${[30, 60, 90].map((v) => chip('turnSec', v, `${v} с`)).join('')}</div></div>
          <div class="param-group"><span class="plabel">Ставка с каждого</span><div class="opts">${STAKE_PRESETS.map((v) => chip('bet', v, stakeLabel(v))).join('')}</div>${stakeInputHtml(r.bet || 0)}</div>
          ${r.bet ? '<p class="note">Ставка списывается со всех в начале партии, банк делят те, кто не остался в дураках. Со ставкой играют только люди - без ботов.</p>' : ''}
          <div class="row">
            <button class="btn alt" id="d-addbot" ${r.seats.length >= r.max ? 'disabled' : ''}>🤖 Добавить бота</button>
          </div>
          <button class="btn spin-btn" id="d-start" ${r.seats.length < 2 ? 'disabled' : ''}>▶ Начать игру</button>
          ${r.seats.length < 2 ? '<p class="note" style="text-align:center">Нужен ещё хотя бы один игрок: отправьте ссылку другу или добавьте бота.</p>' : ''}`
    : '<p class="note" style="text-align:center">Ждём, пока хозяин комнаты начнёт игру…</p>'}
        <button class="btn ghost" id="d-leave">Выйти из комнаты</button>
      </div>`;

    const link = S.data.link;
    $('#d-invite', content).onclick = () => openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(`Сыграем в Дурака? Заходи в комнату ${r.code}`)}`);
    $('#d-copy', content).onclick = async () => { await copyText(link); toast('Ссылка скопирована'); };
    $('#d-leave', content).onclick = leaveRoom;
    $$('[data-kick]', content).forEach((b) => { b.onclick = () => call(() => api.durak.kick(code, Number(b.dataset.kick))); });
    $$('[data-cfg]', content).forEach((b) => { b.onclick = () => call(() => api.durak.settings(code, { [b.dataset.cfg]: Number(b.dataset.v) })); });
    bindStakeInput(content, (n) => call(() => api.durak.settings(code, { bet: n })), '[data-cfg="bet"]');
    $('#d-addbot', content)?.addEventListener('click', () => call(() => api.durak.addBot(code)));
    $('#d-start', content)?.addEventListener('click', () => call(() => api.durak.start(code)));
  };

  /* -------------------------------------------------------------- стол */

  const myTurn = (g, r) => g.actors.includes(r.mySeat);

  const statusText = (g, r) => {
    const me = r.mySeat;
    const mine = g.players[me];
    if (g.finished) return '';
    if (mine?.out) return 'Вы вышли из игры - наблюдаете за партией';
    const names = g.actors.map((i) => g.players[i].name);
    if (g.actors.includes(me)) {
      if (me === g.defender) return g.table.length ? 'Отбивайтесь или возьмите карты' : '';
      if (!g.table.length) return 'Ваш ход - выберите карту';
      return g.taking ? 'Защитник берёт - можно подкинуть ещё' : 'Можно подкинуть или нажать «Бито»';
    }
    if (g.taking) return 'Ждём, пока подкинут карты';
    if (g.actors.includes(g.defender)) return `${g.players[g.defender].name} отбивается`;
    return names.length ? `Ходит: ${names.join(', ')}` : '';
  };

  const lastEventText = (g) => {
    const e = g.lastEvent;
    if (!e || !g.players[e.by]) return '';
    return `${g.players[e.by].name} ${EVENT_VERB[e.type] || ''}${e.card ? ` ${e.card}` : ''}`;
  };

  const oppHtml = (p, i, g) => {
    const acting = g.actors.includes(i);
    const cards = Math.min(p.handCount, 6);
    return `
      <div class="opp ${acting ? 'acting' : ''} ${p.out ? 'out' : ''} ${p.online ? '' : 'offline'}" data-seat="${i}">
        <span class="avatar" style="--s:44px"><i>${p.bot ? '🤖' : initial(p.name)}</i>${p.attacker && !p.out ? '<em class="role" title="Атакует">⚔</em>' : ''}${p.defender && !p.out ? '<em class="role" title="Защищается">🛡</em>' : ''}</span>
        <b class="opp-name">${esc(p.name)}</b>
        <span class="opp-cards">${p.out ? '<small>вышел</small>' : `${Array.from({ length: cards }, (_, k) => `<span class="dcard back mini" style="--k:${k}"></span>`).join('')}<small>${p.handCount}</small>`}</span>
        ${p.passed && !p.out ? '<small class="opp-tag">пас</small>' : ''}
      </div>`;
  };

  const sortedHand = (g) => g.hand.slice().sort((a, b) => ((a.s === g.trump) - (b.s === g.trump)) || a.s.localeCompare(b.s) || a.r - b.r);

  const renderGame = () => {
    const r = room();
    const g = game();
    const me = r.mySeat;
    if (g.bout !== S.lastBout && g.bout === 1) { S.seenHand.clear(); S.seenTable.clear(); S.celebrated = false; }
    S.lastBout = g.bout;

    const handScroll = $('.hand-row', content)?.scrollLeft || 0;
    const mine = myTurn(g, r);
    const selected = S.selected && g.legal.defend[S.selected] ? S.selected : null;
    if (!selected) S.selected = null;
    const targets = selected ? g.legal.defend[selected] : [];

    // противники по кругу, начиная со следующего за мной
    const order = g.players.map((_, i) => i).filter((i) => i !== me).sort((a, b) => ((a - me + g.players.length) % g.players.length) - ((b - me + g.players.length) % g.players.length));

    // карту, которую только что выложил соперник, отправляем на стол от его аватара
    const ev = g.lastEvent;
    const fromSeat = ev && (ev.type === 'attack' || ev.type === 'defend') && ev.by !== me && g.players[ev.by] ? ev.by : null;
    let newOrder = 0;
    const pairs = g.table.map((t, i) => {
      const key = `a${t.attack.r}${t.attack.s}`;
      const dkey = t.defense ? `d${t.defense.r}${t.defense.s}` : null;
      const attackNew = !S.seenTable.has(key);
      const defNew = dkey && !S.seenTable.has(dkey);
      const targetable = targets.includes(i);
      return `<div class="pair ${targetable ? 'target' : ''}" data-target="${i}">
        ${face(t.attack, `attack ${attackNew && fromSeat === null ? 'play' : ''}`, `tabindex="-1" ${attackNew && fromSeat !== null ? `data-from="${fromSeat}"` : ''}`, g.trump)}
        ${t.defense ? face(t.defense, `defense ${defNew && fromSeat === null ? 'beat' : ''}`, `tabindex="-1" ${defNew && fromSeat !== null ? `data-from="${fromSeat}"` : ''}`, g.trump) : ''}
      </div>`;
    }).join('') || `<p class="table-empty">${g.finished ? '' : 'Стол пуст'}</p>`;

    const hand = sortedHand(g).map((c) => {
      const playable = mine && (g.legal.attack.includes(c.id) || g.legal.defend[c.id]);
      const isNew = !S.seenHand.has(c.id);
      const delay = isNew ? (newOrder++) * 0.09 : 0;
      return face(c, `hand ${playable ? 'ok' : ''} ${mine && !playable ? 'dim' : ''} ${selected === c.id ? 'sel' : ''} ${isNew ? 'deal' : ''}`, `data-id="${c.id}" style="${isNew ? `animation-delay:${delay}s` : ''}"`, g.trump);
    }).join('');

    const deck = g.deckCount > 0
      ? `<div class="deck"><div class="trump-under">${face(g.trumpCard, 'tcard', 'tabindex="-1" disabled', g.trump)}</div>${back('deck-top')}<span class="deck-n">${g.deckCount}</span></div>`
      : `<div class="deck empty"><span class="trump-suit ${isRed(g.trump) ? 'red' : ''}">${g.trump}</span><small>козырь</small></div>`;

    const me_ = g.players[me];
    const finishedHtml = g.finished ? (() => {
      const lost = g.loserSeat === me;
      const text = g.draw ? 'Ничья!' : lost ? 'Вы остались в дураках 🤡' : 'Вы победили! 🏆';
      const sub = (g.draw ? 'Все избавились от карт одновременно' : lost ? '' : (g.loserSeat >= 0 ? `Дурак - ${esc(g.players[g.loserSeat].name)}` : '')) + (r.bet ? ` ${deltaHtml(r.myDelta)}` : '');
      return `<div class="wresult ${g.draw ? '' : lost ? 'lose' : 'win'}"><b>${text}</b>${sub ? `<span>${sub}</span>` : ''}</div>
        <div class="row">${r.isHost ? '<button class="btn" id="d-rematch">🔁 Ещё партию</button>' : '<p class="note" style="flex:1;text-align:center;align-self:center">Хозяин может начать новую партию</p>'}
        <button class="btn ghost" id="d-leave">Выйти</button></div>`;
    })() : '';

    const actions = !g.finished ? `
      <div class="d-actions">
        <button class="btn alt small" id="d-take" ${g.legal.canTake ? '' : 'hidden'}>Беру</button>
        <button class="btn small" id="d-pass" ${g.legal.canPass ? '' : 'hidden'}>${g.taking ? 'Готово' : 'Бито'}</button>
      </div>` : '';

    content.innerHTML = `
      <div class="game-wrap durak ${S.offline ? '' : ''}">
        <div class="opps">${order.map((i) => oppHtml(g.players[i], i, g)).join('')}</div>
        <div class="felt">
          ${deck}
          <div class="table-area">${pairs}</div>
          <div class="discard"><span>🗑</span><small>${g.discardCount}</small></div>
        </div>
        <div class="d-status ${mine ? 'mine' : ''}" aria-live="polite">
          <div class="turn-timer ${g.actors.length ? '' : 'idle'}"><i id="d-bar"></i></div>
          <b>${esc(statusText(g, r))}</b>
          <small>${esc(lastEventText(g))}</small>
        </div>
        ${actions}
        ${finishedHtml}
        <div class="hand-row" id="d-hand">${me_?.out && !g.hand.length ? '' : hand}</div>
        <button class="btn ghost small" id="d-exit" ${g.finished ? 'hidden' : ''}>Выйти из партии</button>
      </div>`;

    $('#d-hand', content).scrollLeft = handScroll;
    flyFromOpponents();
    flyFromDeck();
    g.hand.forEach((c) => S.seenHand.add(c.id));
    S.seenHand.forEach((id) => { if (!g.hand.some((c) => c.id === id)) S.seenHand.delete(id); });
    S.seenTable.clear();
    g.table.forEach((t) => { S.seenTable.add(`a${t.attack.r}${t.attack.s}`); if (t.defense) S.seenTable.add(`d${t.defense.r}${t.defense.s}`); });

    bindGame(g, r);
    updateTimer();
    if (g.finished && !S.celebrated) {
      S.celebrated = true;
      haptic(g.loserSeat === me ? 'error' : 'success');
      if (g.loserSeat !== me) setTimeout(() => active && confetti($('.felt', content), { count: 60 }), 250);
    } else if (!g.finished && mine && S.data) haptic('light');
  };

  /** Раздача: новые карты руки по очереди плавно перелетают из колоды на своё место. */
  const flyFromDeck = () => {
    if (reducedMotion()) return;
    const deck = $('.deck', content);
    if (!deck || !deck.animate) return;
    const from = deck.getBoundingClientRect();
    let n = 0;
    $$('.hand-row .dcard.deal', content).forEach((el) => {
      const b = el.getBoundingClientRect();
      const dx = from.left + from.width / 2 - (b.left + b.width / 2);
      const dy = from.top + from.height / 2 - (b.top + b.height / 2);
      el.animate([
        { transform: `translate(${dx}px,${dy}px) scale(.55) rotate(-18deg)`, opacity: 0 },
        { opacity: 1, offset: 0.2 },
        { transform: 'none', opacity: 1 },
      ], { duration: 560, delay: n * 110, easing: 'cubic-bezier(.22,.8,.3,1)', fill: 'backwards' });
      n += 1;
    });
  };

  /** Плавный вылет карты соперника: от его аватара к месту на столе. */
  const flyFromOpponents = () => {
    if (reducedMotion()) return;
    let n = 0;
    $$('.dcard[data-from]', content).forEach((el) => {
      const source = $(`.opp[data-seat="${el.dataset.from}"] .avatar`, content);
      if (!source || !el.animate) return;
      const a = source.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      const dx = a.left + a.width / 2 - (b.left + b.width / 2);
      const dy = a.top + a.height / 2 - (b.top + b.height / 2);
      const end = getComputedStyle(el).transform;
      const rest = end && end !== 'none' ? end : 'none';
      const big = rest === 'none' ? 'scale(1.1)' : `${rest} scale(1.1)`;
      el.animate([
        { transform: `translate(${dx}px,${dy}px) scale(.4) rotate(-24deg)`, opacity: 0 },
        { opacity: 1, offset: 0.22 },
        { transform: big, opacity: 1, offset: 0.8 },
        { transform: rest, opacity: 1 },
      ], { duration: 620, delay: n * 140, easing: 'cubic-bezier(.22,.8,.3,1)', fill: 'backwards' });
      n += 1;
    });
  };

  const bindGame = (g, r) => {
    const me = r.mySeat;
    $('#d-hand', content).onclick = (e) => {
      const el = e.target.closest('[data-id]');
      if (!el || g.finished) return;
      const id = el.dataset.id;
      if (!myTurn(g, r)) { toast('Сейчас не ваш ход', 1400); playClass(el, 'nope'); return; }
      if (me === g.defender) {
        const targets = g.legal.defend[id];
        if (!targets?.length) { toast('Этой картой не побить', 1600); playClass(el, 'nope'); haptic('warning'); return; }
        if (targets.length === 1) { S.selected = null; sendAction({ type: 'defend', card: id, target: targets[0] }); return; }
        S.selected = S.selected === id ? null : id;
        render();
        return;
      }
      if (!g.legal.attack.includes(id)) { toast(g.table.length ? 'Подкидывать можно только те же достоинства, что на столе' : 'Этой картой сейчас нельзя сходить', 2200); playClass(el, 'nope'); haptic('warning'); return; }
      sendAction({ type: 'attack', card: id });
    };
    $$('.pair.target', content).forEach((el) => {
      el.onclick = () => {
        if (!S.selected) return;
        const card = S.selected;
        S.selected = null;
        sendAction({ type: 'defend', card, target: Number(el.dataset.target) });
      };
    });
    $('#d-take', content)?.addEventListener('click', () => sendAction({ type: 'take' }));
    $('#d-pass', content)?.addEventListener('click', () => sendAction({ type: 'pass' }));
    $('#d-rematch', content)?.addEventListener('click', () => call(() => api.durak.rematch(code)));
    $('#d-leave', content)?.addEventListener('click', leaveRoom);
    $('#d-exit', content)?.addEventListener('click', () => {
      if (window.confirm('Выйти из партии? Вместо вас продолжит играть бот.')) leaveRoom();
    });
  };

  /** Полоска времени хода: считается по часам сервера, чтобы у всех совпадала. */
  const updateTimer = () => {
    const g = game();
    const bar = $('#d-bar', content);
    if (!g || !bar || g.finished || !g.deadline || !g.actors.length) return;
    const total = room().turnSec * 1000;
    const left = Math.max(0, g.deadline - (Date.now() + S.skew));
    bar.style.width = `${Math.min(100, (left / total) * 100)}%`;
    bar.parentElement.classList.toggle('low', left < 8000);
  };

  function render() {
    if (S.closed || !S.data) return;
    if (room().status === 'lobby') renderLobby();
    else renderGame();
  }

  tick = setInterval(updateTimer, 300);
  loop();
}
