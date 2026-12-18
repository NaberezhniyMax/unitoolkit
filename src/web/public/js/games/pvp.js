import { api } from '../api.js';
import { $, $$, esc, copyText } from '../util.js';
import { toast, pushScreen, popScreen, navigate } from '../ui.js';
import { haptic, openTelegramLink } from '../tg.js';
import { confetti, wait } from './fx.js';
import { syncBalance, stakeChips, stakeLabel, deltaHtml, bindStakeInput } from './bet.js';

/* Общий каркас игр на двоих (крестики-нолики и морской бой): меню "с другом", лобби с приглашением,
   опрос сервера, шапка с игроками/счётом/таймером, экран итога с реваншем.
   Сами игры регистрируются через registerPvpGame и рисуют только свою доску. */

const GAMES = {
  ttt: { title: 'Крестики-нолики', invite: 'Сыграем в крестики-нолики?', module: './tictactoe.js' },
  bs: { title: 'Морской бой', invite: 'Сыграем в морской бой?', module: './battleship.js' },
  ck: { title: 'Шашки', invite: 'Сыграем в шашки?', module: './checkers.js' },
};
const impls = {};

/** impl = { mount(ctx) -> { update(data, room) }, endText(data, room) -> { text, kind } } */
export function registerPvpGame(type, impl) { impls[type] = impl; }

const initial = (name) => esc(((name || '?').trim()[0] || '?').toUpperCase());

/* =================================================================== меню "с другом" */

export function renderPvpMenu(host, type) {
  let active = true;
  const opt = { bet: 0 };
  const draw = (resume) => {
    if (!active || !host.isConnected) return;
    host.innerHTML = `
      <div class="pvp-menu">
        ${resume ? `<button class="resume-card" id="pv-resume"><span class="gr"><b>Продолжить игру</b><small>Комната ${esc(resume.code)} · ${resume.status === 'playing' ? 'партия идёт' : resume.status === 'lobby' ? 'ждём соперника' : 'партия окончена'}</small></span>→</button>` : ''}
        <p class="note game-hint">Создайте комнату и отправьте ссылку другу - партия начнётся, как только он зайдёт.</p>
        <div class="param-group"><span class="plabel">Ставка с каждого (баланс игры)</span>${stakeChips('bet', opt.bet)}</div>
        <button class="btn" id="pv-create">👥 Создать комнату и пригласить</button>
        <h2>Есть код?</h2>
        <div class="row guess-form">
          <input id="pv-code" type="text" maxlength="8" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="Код комнаты">
          <button class="btn" id="pv-join" style="width:auto;flex:none;padding:0 22px">Войти</button>
        </div>
      </div>`;
    host.querySelectorAll('[data-opt="bet"]').forEach((b) => {
      b.onclick = () => {
        opt.bet = Number(b.dataset.v);
        host.querySelectorAll('[data-opt="bet"]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      };
    });
    bindStakeInput(host, (n) => { opt.bet = n; });
    if (resume) $('#pv-resume', host).onclick = () => openPvpRoom(type, resume.code);

    const guard = async (btn, fn) => {
      if (btn.disabled) return;
      btn.disabled = true;
      try { await fn(); } catch (err) { toast(err.message || 'Не удалось выполнить'); }
      if (host.isConnected) btn.disabled = false;
    };
    $('#pv-create', host).onclick = (e) => guard(e.currentTarget, async () => { const res = await api.pvp.create(type, { bet: opt.bet }); openPvpRoom(type, res.room.code); });
    const join = () => guard($('#pv-join', host), async () => {
      const code = $('#pv-code', host).value.trim().toUpperCase();
      if (!/^[A-Z0-9]{4,8}$/.test(code)) { toast('Введите код комнаты'); return; }
      await api.pvp.join(type, code);
      openPvpRoom(type, code);
    });
    $('#pv-join', host).onclick = join;
    $('#pv-code', host).addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
  };
  draw(null);
  api.pvp.mine(type).then((res) => { if (res.room) draw(res.room); }).catch(() => { /* без кнопки "продолжить" */ });
  return () => { active = false; };
}

/** Игра с ботом: комната и старт одним запросом. */
export async function startSolo(type, skill) {
  const res = await api.pvp.solo(type, skill);
  openPvpRoom(type, res.room.code);
}

export async function joinPvpInvite(type, code) {
  try {
    await import(GAMES[type].module); // регистрирует игру
    await api.pvp.join(type, code);
    openPvpRoom(type, code);
  } catch (err) {
    toast(err.message || 'Не удалось войти в комнату', 4000);
  }
}

export function openPvpRoom(type, code) {
  navigate(() => pushScreen(`${GAMES[type].title} · ${code}`, (content, screen) => renderRoom(content, screen, type, code)));
}

/* ================================================================= комната */

function renderRoom(content, screen, type, code) {
  const impl = impls[type];
  if (!impl) {
    content.innerHTML = '<div class="center-box"><div class="big">🚪</div><h3>Игра не загружена.</h3></div>';
    return;
  }
  const S = { version: 0, data: null, skew: 0, busy: false, offline: false, closed: false, mode: null, instance: null, celebrated: -1 };
  const controller = new AbortController();
  let active = true;
  let tick = null;

  screen.onClose = () => { active = false; controller.abort(); clearInterval(tick); };
  content.innerHTML = '<div class="center-box" style="min-height:40vh"><div class="spinner"></div><p>Входим в комнату…</p></div>';

  const room = () => S.data?.room;
  const game = () => S.data?.game;

  const apply = (payload) => {
    if (!payload || payload.version === undefined || payload.version < S.version) return;
    const changed = payload.version !== S.version || !S.data;
    S.version = payload.version;
    S.data = payload;
    syncBalance(payload.balance);
    S.skew = (payload.game?.serverTime ?? Date.now()) - Date.now();
    if (changed) render();
  };

  // отправка действия: один запрос за раз, ответ сразу применяется (не ждём очередного опроса)
  const send = async (action) => {
    if (S.busy) return null;
    S.busy = true;
    try {
      const res = await api.pvp.action(type, code, action);
      apply(res);
      return res;
    } catch (err) {
      toast(err.message || 'Ошибка');
      haptic('warning');
      return null;
    } finally { S.busy = false; }
  };

  const leaveRoom = async () => {
    try { await api.pvp.leave(type, code); } catch (err) { /* уже вышли */ }
    popScreen();
  };

  const loop = async () => {
    let failures = 0;
    while (active) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const data = await api.pvp.poll(type, code, S.data ? S.version : undefined, controller.signal);
        if (!active) return;
        if (data.closed) { showClosed('Комната закрыта.'); return; }
        failures = 0;
        if (S.offline) { S.offline = false; $('#pv-offline', content)?.remove(); }
        if (data.room.mySeat < 0) { showClosed('Вас нет в этой комнате.'); return; }
        apply(data);
      } catch (err) {
        if (!active || err.code === 'aborted') return;
        if (err.status === 404 || err.status === 403) { showClosed(err.status === 404 ? 'Комната не найдена или уже закрыта.' : 'Вы не участник этой комнаты.'); return; }
        failures += 1;
        if (!S.offline) { S.offline = true; content.insertAdjacentHTML('afterbegin', '<div class="banner err" id="pv-offline">Нет связи, переподключаемся…</div>'); }
        // eslint-disable-next-line no-await-in-loop
        await wait(Math.min(5000, 700 * failures));
      }
    }
  };

  const showClosed = (text) => {
    S.closed = true;
    clearInterval(tick);
    content.innerHTML = `<div class="center-box"><div class="big">🚪</div><h3>${esc(text)}</h3><button class="btn" id="pv-out" style="max-width:240px">В меню</button></div>`;
    $('#pv-out', content).onclick = () => popScreen();
  };

  /* ------------------------------------------------------------- лобби */

  const renderLobby = () => {
    S.mode = 'lobby';
    S.instance = null;
    const r = room();
    const link = S.data.link;
    content.innerHTML = `
      <div class="game-wrap">
        <div class="room-code"><small>Код комнаты</small><b>${esc(r.code)}</b></div>
        <div class="row">
          <button class="btn" id="pv-invite">📨 Пригласить в Telegram</button>
          <button class="btn alt" id="pv-copy" style="flex:none;width:auto;padding:0 16px" aria-label="Скопировать ссылку">🔗</button>
        </div>
        ${r.bet ? `<div class="banner">Ставка: ${stakeLabel(r.bet)} 💰 с каждого. Победитель забирает банк, при ничьей ставки возвращаются.</div>` : ''}
        <div class="seats">
          <div class="seat me"><span class="avatar sm" style="--s:40px"><i>${initial(r.seats[0]?.name)}</i></span><span class="gr"><b>${esc(r.seats[0]?.name)}</b><small>вы</small></span></div>
          <div class="seat empty"><span class="avatar sm" style="--s:40px"><i>＋</i></span><span class="gr"><b>Ждём соперника</b><small>партия начнётся сразу, как друг зайдёт по ссылке</small></span></div>
        </div>
        <button class="btn ghost" id="pv-leave">Отменить</button>
      </div>`;
    $('#pv-invite', content).onclick = () => openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(`${GAMES[type].invite} Заходи в комнату ${r.code}`)}`);
    $('#pv-copy', content).onclick = async () => { await copyText(link); toast('Ссылка скопирована'); };
    $('#pv-leave', content).onclick = leaveRoom;
  };

  /* ------------------------------------------------------- шапка и итог */

  const playerHtml = (s, i, g, r) => {
    const acting = !g.finished && (g.phase === 'placing' ? !g.ready?.[i] : g.turn === i);
    const tag = g.phase === 'placing' && g.ready?.[i] ? '<small class="pv-tag ok">готов</small>' : s.left ? '<small class="pv-tag">вышел</small>' : !s.online ? '<small class="pv-tag">не в сети</small>' : '<small class="pv-tag">&nbsp;</small>';
    const mark = g.marks ? `<em class="pv-mark ${g.marks[i].toLowerCase()}">${g.marks[i]}</em>` : '';
    return `
      <div class="pv-player ${acting ? 'acting' : ''} ${s.you ? 'me' : ''} ${s.left ? 'gone' : ''}">
        <span class="avatar" style="--s:42px"><i>${s.bot ? '🤖' : initial(s.name)}</i>${mark}</span>
        <b>${esc(s.you ? 'Вы' : s.name)}</b>${tag}
      </div>`;
  };

  const renderBar = () => {
    const r = room();
    const g = game();
    const me = r.mySeat;
    const opp = 1 - me;
    $('#pv-bar', content).innerHTML = `
      ${playerHtml(r.seats[me], me, g, r)}
      <div class="pv-mid"><span class="pv-score"><b>${r.score[me]}</b> : <b>${r.score[opp]}</b></span><span class="pv-timer" id="pv-timer"></span></div>
      ${playerHtml(r.seats[opp], opp, g, r)}`;
  };

  const renderEnd = () => {
    const r = room();
    const g = game();
    const el = $('#pv-end', content);
    if (!g.finished) { el.innerHTML = ''; el.dataset.key = ''; return; }
    const end = impl.endText(g, r);
    const voted = r.rematch[r.mySeat];
    const left = r.seats.some((s) => s.left);
    const key = `${g.seq}:${voted}:${left}:${r.rematch.join()}:${r.myDelta}`;
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    const waiting = voted && !r.rematch.every(Boolean);
    el.innerHTML = `
      <div class="wresult ${end.kind === 'win' ? 'win' : end.kind === 'lose' ? 'lose' : ''}"><b>${esc(end.text)}</b>${r.bet ? deltaHtml(r.myDelta) : ''}</div>
      ${left ? '' : `<button class="btn" id="pv-rematch" ${waiting ? 'disabled' : ''}>${waiting ? 'Ждём соперника…' : 'Реванш'}</button>`}
      <button class="btn ghost" id="pv-leave2">Выйти</button>`;
    $('#pv-rematch', el)?.addEventListener('click', async () => {
      try { apply(await api.pvp.rematch(type, code)); } catch (err) { toast(err.message || 'Ошибка'); }
    });
    $('#pv-leave2', el).onclick = leaveRoom;
    if (S.celebrated !== g.seq) {
      S.celebrated = g.seq;
      haptic(end.kind === 'win' ? 'success' : end.kind === 'lose' ? 'error' : 'warning');
      if (end.kind === 'win') confetti($('.pvp-room', content), { count: 60 });
    }
  };

  const updateTimer = () => {
    const el = $('#pv-timer', content);
    const g = game();
    if (!el) return;
    if (!g || g.finished || !g.deadline) { el.textContent = ''; return; }
    const left = Math.max(0, Math.ceil((g.deadline - (Date.now() + S.skew)) / 1000));
    el.textContent = `⏱ ${left}`;
    el.classList.toggle('warn', left <= 5);
  };

  /* -------------------------------------------------------------- игра */

  const ensureShell = () => {
    if (S.mode === 'game') return;
    S.mode = 'game';
    content.innerHTML = `
      <div class="game-wrap pvp-room">
        <div class="pv-bar" id="pv-bar"></div>
        <div id="pv-game"></div>
        <div class="pv-end" id="pv-end"></div>
      </div>`;
    S.instance = impl.mount({ host: $('#pv-game', content), send, room, game, leave: leaveRoom });
  };

  function render() {
    const r = room();
    if (!r) return;
    if (r.status === 'lobby' || !game()) { renderLobby(); return; }
    ensureShell();
    S.instance.update(game(), r);
    renderBar();
    renderEnd();
    updateTimer();
  }

  tick = setInterval(updateTimer, 500);
  loop();
}
