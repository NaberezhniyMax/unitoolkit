import { api } from './api.js';
import { state } from './state.js';
import { $, $$, esc, ic, fmtNum, fmtDuration, avatarHtml, bindAvatars, crownHtml, adminBadgeHtml, statusBadgeHtml } from './util.js';
import { applyTheme, pushScreen, popScreen, navigate, refreshMain, toast } from './ui.js';
import { openExternal } from './links.js';
import { openAdminPanel } from './admin.js';
import { openPremium, openDonate } from './premium.js';

/* Профиль, настройки приложения и вход в админ-панель (только для администраторов). */

const ROLE_LABEL = { admin: 'Администратор', premium: 'Premium', default: 'Обычный' };
const ROLE_TAG = { admin: 'role-admin', premium: 'role-premium', default: 'role-default' };

let meLoadedAt = Date.now();

export async function reloadMe() {
  const snapshot = () => JSON.stringify([state.me?.balance, state.me?.role, state.me?.premium?.active, state.me?.limits?.maxUploadMb]);
  const before = snapshot();
  try {
    state.me = await api.me();
    meLoadedAt = Date.now();
  } catch (err) { /* остаёмся на прежних данных */ }
  return before !== snapshot();
}

const ROLE_ICON = { admin: adminBadgeHtml, premium: crownHtml };
const roleTag = (role) => `<span class="tag big ${ROLE_TAG[role] || 'role-default'}">${ROLE_ICON[role] ? ROLE_ICON[role]('tag-ico') : ''}${ROLE_LABEL[role] || role}</span>`;

function accrualText() {
  const acc = state.me?.accrual;
  if (!acc) return '';
  const left = Math.max(0, acc.msUntilNext - (Date.now() - meLoadedAt));
  return `Следующее начисление +${fmtNum(acc.amount)} через ${fmtDuration(left)}`;
}

function premiumHint(me) {
  if (me.premium?.forever) return 'Активен бессрочно';
  if (me.premium?.active && me.premium.until) return `Активен до ${new Date(me.premium.until).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}`;
  if (me.premium?.active) return 'Активен';
  if (me.role === 'admin') return 'Лимиты Premium включены для администратора';
  return 'Больше лимит файлов и баланса';
}

export function renderProfile() {
  const me = state.me || { name: 'Гость', username: '', balance: 0 };
  const theme = localStorage.getItem('theme') || 'dark';
  const cfg = state.config || {};

  $('#main').innerHTML = `
    <h2>Профиль</h2>
    <div class="profile-card" id="profile-card">
      ${avatarHtml(me, 64)}
      <div class="gr">
        <b>${esc(me.name)}${statusBadgeHtml(me, 'name-badge')}</b>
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

    <h2>Premium и поддержка</h2>
    <div class="list">
      <button class="li" data-premium>
        ${me.role === 'admin' ? adminBadgeHtml() : (me.premium?.active ? crownHtml() : ic('crown'))}
        <span class="gr"><b>Premium</b><small>${premiumHint(me)}</small></span>
        ${ic('next')}
      </button>
      <button class="li" data-donate>
        ${ic('heart')}
        <span class="gr"><b>Поддержать проект</b><small>Донат разработчику, в том числе в Telegram Stars</small></span>
        ${ic('next')}
      </button>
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
      <p>Максимальный размер файла: <b>${cfg.maxUploadMb || 100} МБ</b> <span class="prem-limit${me.premium?.active || me.role === 'admin' ? ' on' : ''}">(Premium ${cfg.premiumMaxUploadMb || cfg.maxUploadMb || 100} МБ)</span></p>
      <p>Файлов за раз: до <b>${cfg.maxFilesPerTask || 10}</b> <span class="prem-limit${me.premium?.active || me.role === 'admin' ? ' on' : ''}">(Premium - до ${cfg.premiumMaxFilesPerTask || cfg.maxFilesPerTask || 10})</span></p>
      <p>Результаты хранятся: <b>${cfg.storageMinutes || 15} мин</b> <span class="prem-limit${me.premium?.active || me.role === 'admin' ? ' on' : ''}">(Premium ${cfg.premiumStorageMinutes || cfg.storageMinutes || 15} мин)</span></p>
      <p>Версия: <b>${esc(cfg.version || '-')}</b>${cfg.build ? ` <small class="note">· сборка ${esc(cfg.build)}</small>` : ''}</p>
    </div>

    <h2>Ссылки</h2>
    <div class="list">
      <button class="li" data-link="dev">${ic('info')}<span class="gr"><b>Блог разработки</b><small>Новости разработки</small></span>${ic('ext')}</button>
      <button class="li" data-link="log">${ic('clock')}<span class="gr"><b>Список изменений</b><small>История обновлений</small></span>${ic('ext')}</button>
      <button class="li" data-link="tos">${ic('doc')}<span class="gr"><b>Условия использования</b><small>Ru / En</small></span>${ic('ext')}</button>
      <button class="li" data-link="priv">${ic('lock')}<span class="gr"><b>Политика конфиденциальности</b><small>Ru / En</small></span>${ic('ext')}</button>
    </div>`;

  $('#profile-card').onclick = () => navigate(() => pushScreen('Профиль', renderProfileDetail));
  $('#theme-select').onchange = (e) => {
    if (e.target.value === 'dark') localStorage.removeItem('theme');
    else localStorage.setItem('theme', e.target.value);
    applyTheme();
  };
  $('[data-admin]', $('#main'))?.addEventListener('click', openAdminPanel);
  $('[data-premium]', $('#main')).onclick = openPremium;
  $('[data-donate]', $('#main')).onclick = openDonate;
  $$('[data-link]', $('#main')).forEach((b) => { b.onclick = () => openExternal(cfg.links?.[b.dataset.link]); });
  bindAvatars($('#main'));

  // Баланс мог измениться (начисления, правки админа) - тихо обновляем при открытии вкладки.
  reloadMe().then((changed) => { if (changed && state.tab === 'profile' && !state.stack.length) refreshMain(); });
}

function renderProfileDetail(content) {
  const me = state.me;
  content.innerHTML = `
    <div class="card" style="align-items:center;text-align:center">
      ${avatarHtml(me, 80)}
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
        <div class="row-item"><span class="lab">Лимит файла</span><span class="val">${me.limits?.maxUploadMb || '-'} МБ</span></div>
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
  bindAvatars(content);
  reloadMe().then((changed) => { if (changed) toast('Данные профиля обновлены'); });
}
