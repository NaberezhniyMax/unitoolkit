import { api, setApi } from './api.js';
import { demoApi } from './demo.js';
import { state, byId } from './state.js';
import { $, esc, ic } from './util.js';
import { ready, inTelegram, startParam } from './tg.js';
import { applyTheme, initShell, renderNav, renderMain, registerRenderers, refreshMain, toast } from './ui.js';
import { renderHome, renderTools, initFileInput, openTool } from './tools.js';
import { renderGames } from './games.js';
import { renderProfile } from './profile.js';
import { loadTasks } from './tasks.js';

/* Точка входа: загрузка каталога, выбор API (реальный или демо), первая отрисовка. */

applyTheme(); // сразу, чтобы не мигала светлая тема

const params = new URLSearchParams(window.location.search);

/* Вне Telegram приложение недоступно: вместо интерфейса - страница-пасхалка (egg.html).
   Параметр ?demo=1 оставлен только для локальной отладки интерфейса без бота. */
const toEasterEgg = () => { window.location.replace('egg.html'); };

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
 /* try {
    [state.me, state.config] = await Promise.all([api.me(), api.config()]);
    return;
  } catch (err) {
    if (state.demo) throw err;
    // Вне Telegram (обычный браузер, нет подписи initData): никакого интерфейса, только пасхалка.
    if (!inTelegram && (err.code === 'network' || err.status === 401 || err.status === 403)) {
      const redirect = new Error('redirect');
      redirect.code = 'egg';
      throw redirect;
    }
    throw err;
  } */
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
    if (err.code === 'egg') { toEasterEgg(); return; }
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

