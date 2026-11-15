import { api } from './api.js';
import { state } from './state.js';
import { $, $$, esc, ic, fmtNum, fmtDuration } from './util.js';
import { applyTheme, pushScreen, popScreen, navigate, refreshMain, toast } from './ui.js';
import { deepLink, openExternal } from './links.js';
import { openAdminPanel } from './admin.js';

/* Профиль, настройки приложения и вход в админ-панель (только для администраторов). */

const ROLE_LABEL = { admin: 'Администратор', premium: 'Premium', default: 'Обычный' };
const ROLE_TAG = { admin: 'role-admin', premium: 'role-premium', default: 'role-default' };

let meLoadedAt = Date.now();

export async function reloadMe() {
  const before = JSON.stringify([state.me?.balance, state.me?.role]);
  try {
    state.me = await api.me();
    meLoadedAt = Date.now();
  } catch (err) { /* остаёмся на прежних данных */ }
  return before !== JSON.stringify([state.me?.balance, state.me?.role]);
}

const roleTag = (role) => `<span class="tag big ${ROLE_TAG[role] || 'role-default'}">${ROLE_LABEL[role] || role}</span>`;

function accrualText() {
  const acc = state.me?.accrual;
  if (!acc) return '';
  const left = Math.max(0, acc.msUntilNext - (Date.now() - meLoadedAt));
  return `Следующее начисление +${fmtNum(acc.amount)} через ${fmtDuration(left)}`;
}

export function renderProfile() {
  const me = state.me || { name: 'Гость', username: '', balance: 0 };
  const initial = (me.name || 'Г')[0].toUpperCase();
  const theme = localStorage.getItem('theme') || 'dark';
  const cfg = state.config || {};

  $('#main').innerHTML = `
    <h2>Профиль</h2>
    <div class="profile-card" id="profile-card">
      <div class="av">${esc(initial)}</div>
      <div class="gr">
        <b>${esc(me.name)}</b>
        <small>${esc(me.username || '-')}</small>
        <span class="bal">💰 Баланс: ${fmtNum(me.balance)}</span>
      </div>
      ${ic('next')}
    </div>

    <h2>Настройки</h2>
    <div class="card">
      <div class="switch-row">
        <span class="lab"><b>Тема</b><small>Оформление приложения</small></span>
        <select id="theme-select" aria-label="Тема">
          <option value="dark" ${theme === 'dark' ? 'selected' : ''}>Тёмная</option>
          <option value="light" ${theme === 'light' ? 'selected' : ''}>Светлая</option>
          <option value="auto" ${theme === 'auto' ? 'selected' : ''}>Как в Telegram</option>
        </select>
      </div>
    </div>

    ${state.me?.isAdmin ? `
      <h2>Администрирование</h2>
      <div class="list">
        <button class="li" data-admin>
          ${ic('shield')}
          <span class="gr"><b>Админ-панель</b><small>Управление ботом и приложением</small></span>
          ${ic('next')}
        </button>
      </div>` : ''}

    <h2>Информация</h2>
    <div class="card">
      <p>Максимальный размер файла: <b>${cfg.maxUploadMb || 100} МБ</b></p>
      <p>Результаты хранятся: <b>${cfg.storageMinutes || 15} минут</b></p>
      <p>Версия: <b>${esc(cfg.version || '-')}</b></p>
    </div>

    <h2>Ссылки</h2>
    <div class="list">
      <button class="li" data-link="dev">${ic('info')}<span class="gr"><b>DevBlog</b><small>Новости разработки</small></span>${ic('ext')}</button>
      <button class="li" data-link="log">${ic('clock')}<span class="gr"><b>Что нового</b><small>История изменений</small></span>${ic('ext')}</button>
      <button class="li" data-link="tos">${ic('doc')}<span class="gr"><b>Условия использования</b></span>${ic('ext')}</button>
      <button class="li" data-link="priv">${ic('doc')}<span class="gr"><b>Конфиденциальность</b></span>${ic('ext')}</button>
      <button class="li" data-bot>${ic('bot')}<span class="gr"><b>Открыть Telegram-бота</b><small>@${esc(cfg.bot || '')}</small></span>${ic('ext')}</button>
    </div>`;

  $('#profile-card').onclick = () => navigate(() => pushScreen('Профиль', renderProfileDetail));
  $('#theme-select').onchange = (e) => {
    if (e.target.value === 'dark') localStorage.removeItem('theme');
    else localStorage.setItem('theme', e.target.value);
    applyTheme();
  };
  $('[data-admin]', $('#main'))?.addEventListener('click', openAdminPanel);
  $$('[data-link]', $('#main')).forEach((b) => { b.onclick = () => openExternal(cfg.links?.[b.dataset.link]); });
  $('[data-bot]', $('#main')).onclick = () => deepLink('');

  // Баланс мог измениться (начисления, правки админа) - тихо обновляем при открытии вкладки.
  reloadMe().then((changed) => { if (changed && state.tab === 'profile' && !state.stack.length) refreshMain(); });
}

function renderProfileDetail(content) {
  const me = state.me;
  const initial = (me.name || 'Г')[0].toUpperCase();
  content.innerHTML = `
    <div class="card" style="align-items:center;text-align:center">
      <div class="av" style="width:80px;height:80px;border-radius:50%;background:var(--accent);color:#fff;display:grid;place-items:center;font-size:32px;font-weight:700">${esc(initial)}</div>
      <b style="font-size:20px">${esc(me.name)}</b>
      <small style="color:var(--hint)">${esc(me.username || '-')}</small>
      ${roleTag(me.role)}
    </div>

    <div class="card">
      <h3>Данные профиля</h3>
      <div class="profile-detail">
        <div class="row-item"><span class="lab">Имя</span><span class="val">${esc(me.name)}</span></div>
        <div class="row-item"><span class="lab">Username</span><span class="val">${esc(me.username || '-')}</span></div>
        <div class="row-item"><span class="lab">ID</span><span class="val">${esc(String(me.id))}</span></div>
        <div class="row-item"><span class="lab">Язык Telegram</span><span class="val">${esc(me.lang)}</span></div>
        <div class="row-item"><span class="lab">Действий в боте</span><span class="val">${fmtNum(me.stats?.actions)}</span></div>
        <div class="row-item"><span class="lab">Выполнено операций</span><span class="val">${fmtNum(me.stats?.operations)}</span></div>
      </div>
    </div>

    <div class="card">
      <h3>💰 Баланс</h3>
      <div class="balance-big">${fmtNum(me.balance)}</div>
      <p style="text-align:center">${esc(accrualText())}</p>
      <p class="note" style="text-align:center">Баланс общий с играми бота. Начисление идёт, пока вы пользуетесь ботом: после 2 дней без активности оно приостанавливается и возобновляется с первого же действия.</p>
    </div>
    <button class="btn alt" id="profile-back">Назад</button>`;
  content.querySelector('#profile-back').onclick = () => popScreen();
  reloadMe().then((changed) => { if (changed) toast('Данные профиля обновлены'); });
}
