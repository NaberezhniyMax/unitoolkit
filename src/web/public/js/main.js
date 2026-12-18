import { api, setApi } from './api.js';
import { demoApi } from './demo.js';
import { state, byId } from './state.js';
import { $, esc, ic } from './util.js';
import { ready, inTelegram, startParam, setWebToken, webToken } from './tg.js';
import { applyTheme, initShell, renderNav, renderMain, registerRenderers, refreshMain, toast } from './ui.js';
import { renderHome, renderTools, initFileInput, openTool } from './tools.js';
import { renderGames } from './games.js';
import { renderProfile } from './profile.js';
import { loadTasks } from './tasks.js';

/* Точка входа: загрузка каталога, выбор API (реальный или демо), первая отрисовка. */

applyTheme(); // сразу, чтобы не мигала светлая тема

const params = new URLSearchParams(window.location.search);

/* После входа через Telegram Login Widget сервер возвращает на /app/#wt=<сессия>: сохраняем её и убираем из адресной строки. */
const loginHash = window.location.hash.match(/^#wt=(web\.[A-Za-z0-9_.-]+)$/);
if (loginHash) {
  setWebToken(loginHash[1]);
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

/* Вне Telegram без входа приложение недоступно: вместо интерфейса - кнопка «Войти через Telegram» (если вход из браузера включён),
   иначе страница-пасхалка (egg.html).
   Параметр ?demo=1 оставлен только для локальной отладки интерфейса без бота. */
const toEasterEgg = () => { window.location.replace('egg.html'); };

async function showBrowserLogin() {
  let cfg = null;
  try {
    const response = await fetch('/api/auth/config', { cache: 'no-store' });
    if (response.ok) cfg = await response.json();
  } catch (err) { /* нет связи - ниже покажем пасхалку */ }
  if (!cfg?.browserLogin || !cfg.bot || params.get('login') === 'disabled') { toEasterEgg(); return; }

  showBoot(`
    <div class="center-box">
      <div class="big">🛠</div>
      <h3>Unitoolkit</h3>
      <p>Войдите через Telegram, чтобы пользоваться приложением в браузере.</p>
      ${params.get('login') === 'failed' ? '<p class="note">Не удалось подтвердить вход. Попробуйте ещё раз.</p>' : ''}
      <div id="tg-login" style="min-height:48px"></div>
      <p class="note">Данные входа проверяет Telegram, пароль не нужен.</p>
    </div>`);
  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://telegram.org/js/telegram-widget.js?22';
  script.setAttribute('data-telegram-login', cfg.bot);
  script.setAttribute('data-size', 'large');
  script.setAttribute('data-radius', '12');
  script.setAttribute('data-request-access', 'write');
  script.setAttribute('data-auth-url', `${window.location.origin}/api/auth/telegram`);
  $('#tg-login').appendChild(script);
}

function showBoot(html) {
  $('#nav').innerHTML = '';
  $('#main').innerHTML = html;
}

async function loadCatalog() {
  const response = await fetch('catalog.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error('Не удалось загрузить каталог инструментов');
  const catalog = await response.json();
  catalog.byId = new Map(catalog.tools.map((t) => [t.id, t]));
  return catalog;
}

async function connect() {
  if (params.get('demo') === '1') {
    setApi(demoApi);
    state.demo = true;
  }
  try {
    [state.me, state.config] = await Promise.all([api.me(), api.config()]);
    return;
  } catch (err) {
    if (state.demo) throw err;
    // Вне Telegram (обычный браузер, нет подписи initData): никакого интерфейса, только пасхалка.
    if (!inTelegram && (err.code === 'network' || err.status === 401 || err.status === 403)) {
      if (webToken && err.status === 401) setWebToken(''); // сессия просрочена - войти заново
      const redirect = new Error('redirect');
      redirect.code = 'egg';
      throw redirect;
    }
    throw err;
  } 
}

async function loadChatFiles() {
  try {
    const files = await api.chatFiles();
    const changed = JSON.stringify(files.map((f) => f.id)) !== JSON.stringify(state.chatFiles.map((f) => f.id));
    state.chatFiles = files;
    if (changed && state.tab === 'home' && !state.stack.length) refreshMain();
  } catch (err) { /* список файлов - необязательная часть */ }
}

function openStartTool() {
  // ссылка-приглашение в комнату "Дурака": t.me/бот?startapp=durak_КОД
  // то же через бота: кнопка «Открыть комнату» ведёт на /app/?room=durak_КОД
  const launch = startParam || params.get('room') || '';
  const invite = (launch.match(/^durak_([A-Za-z0-9]{4,8})$/) || params.get('durak')?.match(/^([A-Za-z0-9]{4,8})$/) || [])[1];
  if (invite) {
    import('./games/durak.js').then((m) => setTimeout(() => m.joinByInvite(invite.toUpperCase()), 350));
    return;
  }
  // приглашения в крестики-нолики (ttt_КОД) и морской бой (bs_КОД)
  const pvp = launch.match(/^(ttt|bs|ck)_([A-Za-z0-9]{4,8})$/);
  const poker = launch.match(/^poker_([A-Za-z0-9]{4,8})$/);
  if (poker) {
    import('./games/poker.js').then((m) => setTimeout(() => m.joinPokerInvite(poker[1].toUpperCase()), 350));
    return;
  }
  if (params.get('game') === 'poker' || launch === 'poker') { // команда /poker
    import('./games/poker.js').then((m) => setTimeout(() => m.openPoker(), 350));
    return;
  }
  if (pvp) {
    import('./games/pvp.js').then((m) => setTimeout(() => m.joinPvpInvite(pvp[1], pvp[2].toUpperCase()), 350));
    return;
  }
  const wanted = params.get('tool') || startParam;
  if (wanted && byId(wanted)) setTimeout(() => openTool(wanted), 350);
}

async function boot() {
  // вне Telegram не показываем никаких надписей - только спиннер до перехода на пасхалку
  showBoot(`<div class="center-box"><div class="spinner"></div>${inTelegram || state.demo ? '<p>Загрузка…</p>' : ''}</div>`);
  try {
    state.catalog = await loadCatalog();
    await connect();
  } catch (err) {
    if (err.code === 'egg') { showBrowserLogin(); return; }
    showBoot(`
      <div class="center-box">
        <div class="big">😕</div>
        <h3>Не удалось запустить</h3>
        <p>${esc(err.message || 'Неизвестная ошибка')}</p>
        <button class="btn" id="boot-retry" style="max-width:260px">${ic('retry')} Повторить</button>
      </div>`);
    $('#boot-retry').onclick = boot;
    return;
  }

  ready();
  registerRenderers({ home: renderHome, tools: renderTools, games: renderGames, profile: renderProfile });
  initShell();
  initFileInput();
  renderNav();
  renderMain();

  loadChatFiles();
  loadTasks().then(() => { if (state.tab === 'home' && !state.stack.length) refreshMain(); });
  openStartTool();

  document.title = `Unitoolkit${state.me?.name ? ` - ${state.me.name}` : ''}`;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadChatFiles(); });
  setInterval(() => { if (!document.hidden) loadChatFiles(); }, 60 * 1000);
}

window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  if (e.reason?.message) toast(e.reason.message);
});

boot();

