import { api } from './api.js';
import { state, isAdmin } from './state.js';
import { $, $$, esc, ic, fmtNum, fmtDate, fmtShortDate, debounce } from './util.js';
import { toast, pushScreen, popScreen, refreshTop, confirmSheet } from './ui.js';
import { haptic } from './tg.js';

/* Админ-панель Mini App. Доступ только администраторам (ADMIN_ID в .env):
   вход скрыт для остальных, а сервер дополнительно проверяет права на КАЖДОМ запросе /api/admin/*. */

const ROLE_TAG = { admin: 'role-admin', premium: 'role-premium', default: 'role-default' };
const ROLE_LABEL = { admin: 'admin', premium: 'premium', default: 'default' };
const ACTION_LABEL = {
  'user.update': 'Изменён пользователь', 'error.status': 'Статус ошибки', 'error.delete': 'Удалена ошибка', 'error.clear': 'Очищен журнал ошибок',
  'error.group.status': 'Статус группы ошибок', 'error.group.delete': 'Удалена группа ошибок', 'availability.set': 'Доступность раздела',
  'feedback.reply': 'Ответ на отзыв', 'broadcast.start': 'Запущена рассылка', 'content.set': 'Обновлён список игр',
  'limits.set': 'Изменены лимиты', 'providers.reset': 'Сброшена пауза провайдеров',
};

const spinner = '<div class="center-box" style="min-height:30vh"><div class="spinner"></div></div>';

/** Загружает данные в контейнер: спиннер, ошибка с кнопкой «Повторить», затем render(data). */
async function loadInto(container, load, render) {
  container.innerHTML = spinner;
  try {
    const data = await load();
    if (!container.isConnected) return;
    container.innerHTML = '';
    render(data);
  } catch (err) {
    if (!container.isConnected) return;
    container.innerHTML = `<div class="banner err">${ic('error')}<span>${esc(err.message)}</span></div><button class="btn alt" data-retry-load>Повторить</button>`;
    container.querySelector('[data-retry-load]').onclick = () => loadInto(container, load, render);
  }
}

const roleBadge = (role) => `<span class="role-badge tag ${ROLE_TAG[role] || 'role-default'}">${ROLE_LABEL[role] || esc(role)}</span>`;
const chips = (items, current, attr) => `<div class="opts">${items.map(([v, label]) => `<button class="ch" data-${attr}="${esc(v)}" aria-pressed="${String(current) === String(v)}">${esc(label)}</button>`).join('')}</div>`;

/* ------------------------------------------------------------------ главная панели */

export function openAdminPanel() {
  if (!isAdmin()) return toast('Недостаточно прав');
  return pushScreen('Админ-панель', renderAdminPanel);
}

function renderAdminPanel(content) {
  const holder = document.createElement('div');
  holder.className = 'stack';
  content.appendChild(holder);

  loadInto(holder, () => api.admin.overview(), (o) => {
    const row = (id, icon, title, sub, badge) => `
      <button class="li" data-section="${id}">
        ${ic(icon)}
        <span class="gr"><b>${title}</b><small>${sub}</small></span>
        ${badge ? `<span class="badge">${badge}</span>` : ''}${ic('next')}
      </button>`;

    holder.innerHTML = `
      <div class="stat-grid">
        <div class="stat"><b>${fmtNum(o.users)}</b><small>пользователей</small></div>
        <div class="stat"><b>${fmtNum(o.active24h)}</b><small>активны за 24 часа</small></div>
        <div class="stat"><b>${fmtNum(o.tasks24h)}</b><small>задач за 24 часа${o.tasksActive ? ` (в работе: ${o.tasksActive})` : ''}</small></div>
        <div class="stat ${o.blocked ? 'alert' : ''}"><b>${fmtNum(o.blocked)}</b><small>заблокировали бота</small></div>
      </div>
      <div class="list">
        ${row('users', 'user', 'Пользователи', 'Роли, балансы, блокировки')}
        ${row('errors', 'error', 'Журнал ошибок', 'Группы, стектрейс, статусы', o.errorsNew)}
        ${row('avail', 'tools', 'Доступность разделов', 'Включение и отключение разделов')}
        ${row('limits', 'tools', 'Лимиты и конвертация', 'Размер файлов, хранение, баланс, облачные провайдеры')}
        ${row('feedback', 'msg', 'Отзывы', 'Переписка с пользователями', o.feedbackNew)}
        ${row('broadcast', 'send', 'Рассылка', 'Сообщение пользователям бота')}
        ${row('content', 'game', 'Контент игр', 'Словари для игр бота')}
        ${row('audit', 'list', 'Журнал действий', 'Кто и что менял в панели')}
      </div>`;
    const screens = {
      users: ['Пользователи', renderUsers], errors: ['Журнал ошибок', renderErrors], avail: ['Доступность разделов', renderAvailability], limits: ['Лимиты и конвертация', renderLimits],
      feedback: ['Отзывы', renderFeedback], broadcast: ['Рассылка', renderBroadcast], content: ['Контент игр', renderContent], audit: ['Журнал действий', renderAudit],
    };
    $$('[data-section]', holder).forEach((b) => { b.onclick = () => pushScreen(...screens[b.dataset.section], b.dataset.section === 'users' ? 'admin-users' : null); });
  });
}

/* ------------------------------------------------------------------ пользователи */

const usersFilter = { q: '', sort: 'recent', role: '', blocked: false };
const PAGE = 20;

function renderUsers(content) {
  content.innerHTML = `
    <div class="search">${ic('search')}<input id="u-search" type="search" placeholder="Имя, @username или ID" autocomplete="off" value="${esc(usersFilter.q)}"></div>
    <div class="switch-row" style="padding:0"><span class="lab"><small>Сортировка</small></span>
      <select id="u-sort" aria-label="Сортировка">
        ${[['recent', 'По активности'], ['new', 'Новые'], ['actions', 'По действиям'], ['operations', 'По операциям'], ['balance', 'По балансу']].map(([v, l]) => `<option value="${v}" ${usersFilter.sort === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select></div>
    ${chips([['', 'Все'], ['admin', 'Админы'], ['premium', 'Premium'], ['default', 'Обычные']], usersFilter.role, 'urole')}
    <div class="opts"><button class="ch" id="u-blocked" aria-pressed="${usersFilter.blocked}">🚫 Заблокировали бота</button></div>
    <div id="u-count" class="note"></div>
    <div class="list" id="u-list"></div>
    <div class="pager" id="u-pager"></div>`;

  const list = $('#u-list', content);
  const pager = $('#u-pager', content);
  let offset = 0;

  const card = (u) => `
    <button class="user-crm-card ${u.blockedBot ? 'blocked' : ''}" data-user="${u.id}">
      <div class="header">
        <div class="name">${esc(u.name)} <span class="hint">${esc(u.username || '')}</span></div>
        <span>${u.blockedBot ? '🚫 ' : ''}${roleBadge(u.role)}</span>
      </div>
      <div class="info-row"><span>ID: <b>${u.id}</b></span><span>Баланс: <b>${fmtNum(u.balance)}</b></span></div>
      <div class="info-row"><span>Рег: <b>${fmtShortDate(u.regDate)}</b></span><span>Акт: <b>${fmtDate(u.lastActivity)}</b></span></div>
      <div class="info-row"><span>Действий: <b>${fmtNum(u.actions)}</b></span><span>Операций: <b>${fmtNum(u.operations)}</b></span></div>
    </button>`;

  const fetchPage = async (reset) => {
    if (reset) { offset = 0; list.innerHTML = ''; }
    pager.innerHTML = '<div class="spinner"></div>';
    try {
      const res = await api.admin.users({ q: usersFilter.q, sort: usersFilter.sort, role: usersFilter.role, blocked: usersFilter.blocked ? '1' : '', limit: PAGE, offset });
      if (!content.isConnected) return;
      list.insertAdjacentHTML('beforeend', res.items.map(card).join(''));
      offset += res.items.length;
      $('#u-count', content).textContent = `Найдено: ${fmtNum(res.total)}`;
      if (!res.items.length && reset) list.innerHTML = '<div class="empty">Никого не найдено.</div>';
      pager.innerHTML = offset < res.total ? '<button class="btn small alt" id="u-more">Показать ещё</button>' : '';
      $('#u-more', content)?.addEventListener('click', () => fetchPage(false));
    } catch (err) {
      pager.innerHTML = `<div class="banner err">${ic('error')}<span>${esc(err.message)}</span></div>`;
    }
  };

  // Один делегированный обработчик на весь список (карточки добавляются порциями).
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-user]');
    if (b) openUserEdit(b.dataset.user);
  });

  $('#u-search', content).addEventListener('input', debounce((e) => { usersFilter.q = e.target.value.trim(); fetchPage(true); }, 350));
  $('#u-sort', content).onchange = (e) => { usersFilter.sort = e.target.value; fetchPage(true); };
  $$('[data-urole]', content).forEach((b) => {
    b.onclick = () => { usersFilter.role = b.dataset.urole; $$('[data-urole]', content).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); fetchPage(true); };
  });
  $('#u-blocked', content).onclick = (e) => { usersFilter.blocked = !usersFilter.blocked; e.currentTarget.setAttribute('aria-pressed', String(usersFilter.blocked)); fetchPage(true); };
  fetchPage(true);
}

function openUserEdit(id) {
  pushScreen('Пользователь', (content) => {
    const holder = document.createElement('div');
    holder.className = 'stack';
    content.appendChild(holder);
    loadInto(holder, async () => {
      // Берём актуальные данные с сервера (баланс мог измениться с момента загрузки списка).
      const res = await api.admin.users({ q: String(id), limit: 5 });
      const user = res.items.find((u) => String(u.id) === String(id));
      if (!user) throw new Error('Пользователь не найден.');
      return user;
    }, (user) => renderUserEdit(holder, user));
  });
}

function renderUserEdit(content, user) {
  let role = user.role === 'premium' ? 'premium' : 'default';
  content.innerHTML = `
    <div class="card">
      <h3>${esc(user.name)}</h3>
      <p>ID: ${user.id}${user.username ? ` · ${esc(user.username)}` : ''}</p>
      <div>${roleBadge(user.role)} ${user.blockedBot ? '<span class="tag err">🚫 заблокировал бота</span>' : ''}</div>

      <div class="param-group" style="margin-top:12px">
        <div class="param-label">Роль</div>
        ${user.isAdmin
          ? '<p class="note">Роль администратора задаётся переменной ADMIN_ID в .env сервера и из приложения не меняется.</p>'
          : `${chips([['default', 'Default'], ['premium', 'Premium']], role, 'role')}
             <p class="note">Выдать роль admin из интерфейса нельзя - это защита от повышения привилегий.</p>`}
      </div>

      <div class="param-group" style="margin-top:12px">
        <label class="param-label" for="edit-balance">Баланс</label>
        <input type="number" id="edit-balance" inputmode="numeric" min="0" max="1000000000" step="1" value="${user.balance}">
      </div>

      <div style="margin-top:8px">
        <div class="kv"><span>Регистрация</span><span>${fmtDate(user.regDate)}</span></div>
        <div class="kv"><span>Последняя активность</span><span>${fmtDate(user.lastActivity)}</span></div>
        <div class="kv"><span>Действий / операций</span><span>${fmtNum(user.actions)} / ${fmtNum(user.operations)}</span></div>
        ${user.lang ? `<div class="kv"><span>Язык</span><span>${esc(user.lang)}</span></div>` : ''}
      </div>
    </div>
    <button class="btn" id="save-user">Сохранить</button>`;

  $$('[data-role]', content).forEach((b) => {
    b.onclick = () => { role = b.dataset.role; $$('[data-role]', content).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
  });

  $('#save-user', content).onclick = async (e) => {
    const balance = Number($('#edit-balance', content).value);
    if (!Number.isFinite(balance) || balance < 0 || balance > 1e9) return toast('Баланс - число от 0 до 1 000 000 000');
    const body = {};
    if (Math.round(balance) !== user.balance) body.balance = Math.round(balance);
    if (!user.isAdmin && role !== (user.role === 'premium' ? 'premium' : 'default')) body.role = role;
    if (!Object.keys(body).length) return toast('Изменений нет');

    e.currentTarget.disabled = true;
    try {
      await api.admin.patchUser(user.id, body);
      haptic('success');
      toast('Сохранено');
      popScreen();
      if (state.stack[state.stack.length - 1]?.kind === 'admin-users') refreshTop();
    } catch (err) {
      toast(err.message);
      haptic('error');
      e.currentTarget.disabled = false;
    }
  };
}

/* ------------------------------------------------------------------ журнал ошибок */

const errFilter = { view: 'groups', module: '', status: '', q: '' };

function renderErrors(content) {
  content.innerHTML = '<div id="err-controls" class="stack"></div><div id="err-body" class="stack"></div>';
  const controls = $('#err-controls', content);
  const body = $('#err-body', content);

  const draw = async () => {
    await loadInto(body, () => api.admin.errors({ view: errFilter.view, module: errFilter.module, status: errFilter.status, q: errFilter.q, limit: 40 }), (res) => {
      body.innerHTML = res.items.length ? `<div class="note">Всего: ${fmtNum(res.total)}</div><div class="list">${res.items.map(errCard).join('')}</div>` : '<div class="empty">Ошибок нет 🎉</div>';
      $$('[data-err]', body).forEach((b) => { b.onclick = () => openErrorDetail(b.dataset.err, errFilter.view === 'groups'); });
    });
  };

  const errCard = (e) => errFilter.view === 'groups' ? `
    <button class="user-crm-card" data-err="${esc(e.key)}">
      <div class="header"><div class="name">${esc(e.module)} <span class="hint">${esc(e.type)}</span></div>
        <span class="tag ${e.newCount ? 'err' : 'ok'}">${e.newCount ? `${e.newCount} новых` : 'решено'}</span></div>
      <div style="font-size:13px">${esc(e.message).slice(0, 200)}</div>
      <div class="info-row"><span>Повторов: <b>${e.count}</b></span><span>Пользователей: <b>${e.usersCount}</b></span></div>
      <div class="info-row"><span>Последняя: <b>${fmtDate(e.lastAt)}</b></span></div>
    </button>` : `
    <button class="user-crm-card" data-err="${e.id}">
      <div class="header"><div class="name">#${e.id} · ${esc(e.module)} <span class="hint">${esc(e.type)}</span></div>
        <span class="tag ${e.status === 'new' ? 'err' : 'ok'}">${e.status === 'new' ? 'новая' : 'решена'}</span></div>
      <div style="font-size:13px">${esc(e.message).slice(0, 200)}</div>
      <div class="info-row"><span>${fmtDate(e.createdAt)}</span><span>User: <b>${e.userId ?? '-'}</b></span></div>
    </button>`;

  const drawControls = (modules, newCount) => {
    controls.innerHTML = `
      <div class="search">${ic('search')}<input id="e-search" type="search" placeholder="Поиск по тексту, модулю, ID" value="${esc(errFilter.q)}" autocomplete="off"></div>
      ${chips([['groups', 'Группы'], ['list', 'Все записи']], errFilter.view, 'eview')}
      ${chips([['', 'Любой статус'], ['new', `Новые${newCount ? ` (${newCount})` : ''}`], ['done', 'Решённые']], errFilter.status, 'estatus')}
      <div class="switch-row" style="padding:0"><span class="lab"><small>Модуль</small></span>
        <select id="e-module" aria-label="Модуль"><option value="">Все</option>${modules.map((m) => `<option value="${esc(m)}" ${errFilter.module === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></div>
      <button class="btn small ghost" id="e-clear" style="align-self:flex-start">${ic('trash')} Очистить журнал</button>`;
    $('#e-search', controls).addEventListener('input', debounce((e) => { errFilter.q = e.target.value.trim(); draw(); }, 350));
    $$('[data-eview]', controls).forEach((b) => { b.onclick = () => { errFilter.view = b.dataset.eview; $$('[data-eview]', controls).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); draw(); }; });
    $$('[data-estatus]', controls).forEach((b) => { b.onclick = () => { errFilter.status = b.dataset.estatus; $$('[data-estatus]', controls).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); draw(); }; });
    $('#e-module', controls).onchange = (e) => { errFilter.module = e.target.value; draw(); };
    $('#e-clear', controls).onclick = async () => {
      if (!(await confirmSheet({ title: 'Очистить журнал ошибок?', text: 'Все записи будут удалены без возможности восстановления.', confirmLabel: 'Очистить', danger: true }))) return;
      try { await api.admin.clearErrors(); toast('Журнал очищен'); draw(); } catch (err) { toast(err.message); }
    };
  };

  api.admin.errorMeta().then((meta) => { if (content.isConnected) drawControls(meta.modules || [], meta.newCount); }).catch(() => drawControls([], 0));
  draw();
}

function openErrorDetail(key, isGroup) {
  pushScreen('Ошибка', (content) => {
    const holder = document.createElement('div');
    holder.className = 'stack';
    content.appendChild(holder);
    loadInto(holder, async () => (isGroup ? api.admin.errorGroup(key) : { latest: await api.admin.errorItem(key), group: null }), ({ latest, group }) => {
      holder.innerHTML = `
        <div class="card">
          <h3>${esc(latest.module)} · ${esc(latest.type)}</h3>
          <p style="color:var(--text);white-space:pre-wrap">${esc(latest.message)}</p>
          <div class="kv"><span>Запись</span><span>#${latest.id}</span></div>
          <div class="kv"><span>Время</span><span>${fmtDate(latest.createdAt)}</span></div>
          <div class="kv"><span>Пользователь</span><span>${latest.userId ?? '-'}</span></div>
          ${group ? `<div class="kv"><span>Повторов</span><span>${group.count} (новых: ${group.newCount})</span></div><div class="kv"><span>Затронуто пользователей</span><span>${group.usersCount}</span></div>` : ''}
          ${latest.context?.callback ? `<div class="kv"><span>Действие</span><span>${esc(latest.context.callback)}</span></div>` : ''}
        </div>
        <div class="card"><h3>Stack trace</h3><div class="stack-trace">${esc(latest.stack || 'Стектрейс не сохранён')}</div></div>
        <div class="row">
          <button class="btn alt" id="err-toggle">${(group ? group.newCount > 0 : latest.status === 'new') ? 'Отметить решённой' : 'Вернуть в новые'}</button>
          <button class="btn danger" id="err-delete">${ic('trash')} Удалить</button>
        </div>`;

      const resolved = group ? group.newCount === 0 : latest.status === 'done';
      $('#err-toggle', holder).onclick = async () => {
        const status = resolved ? 'new' : 'done';
        try {
          if (group) await api.admin.setGroupStatus(key, status); else await api.admin.setErrorStatus(latest.id, status);
          toast('Статус обновлён');
          popScreen();
          refreshTop();
        } catch (err) { toast(err.message); }
      };
      $('#err-delete', holder).onclick = async () => {
        if (!(await confirmSheet({ title: group ? 'Удалить группу ошибок?' : 'Удалить запись?', confirmLabel: 'Удалить', danger: true }))) return;
        try {
          if (group) await api.admin.deleteGroup(key); else await api.admin.deleteError(latest.id);
          toast('Удалено');
          popScreen();
          refreshTop();
        } catch (err) { toast(err.message); }
      };
    });
  });
}

/* ------------------------------------------------------------------ доступность */

function renderAvailability(content) {
  const holder = document.createElement('div');
  holder.className = 'stack';
  content.appendChild(holder);
  loadInto(holder, () => api.admin.availability(), (sections) => {
    holder.innerHTML = `
      <div class="card"><p>Отключённый раздел недоступен обычным пользователям в боте и в приложении. Администратор видит всё всегда, чтобы случайно не закрыть доступ самому себе.</p></div>
      <div class="card" id="avail-list"></div>`;
    const list = $('#avail-list', holder);
    list.innerHTML = sections.map((s) => `
      <div class="switch-row" role="switch" aria-checked="${s.enabled}" tabindex="0" data-section="${s.id}">
        <span class="lab"><b>${esc(s.label)}</b><small>${s.enabled ? 'Включён' : 'Отключён'}</small></span>
        <span class="sw"></span>
      </div>`).join('');
    $$('[data-section]', list).forEach((row) => {
      const toggle = async () => {
        const enabled = row.getAttribute('aria-checked') !== 'true';
        row.setAttribute('aria-checked', String(enabled)); // оптимистично
        row.querySelector('small').textContent = enabled ? 'Включён' : 'Отключён';
        try {
          await api.admin.setAvailability(row.dataset.section, enabled);
          haptic('light');
        } catch (err) {
          row.setAttribute('aria-checked', String(!enabled));
          row.querySelector('small').textContent = !enabled ? 'Включён' : 'Отключён';
          toast(err.message);
        }
      };
      row.onclick = toggle;
      row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };
    });
  });
}

/* ------------------------------------------------------------------ лимиты */

const GROUP_TITLE = { upload: 'Загрузка и хранение', economy: 'Начисление баланса' };
const PROVIDER_LABEL = { cloudconvert: 'CloudConvert', ilovepdf: 'iLovePDF', local: 'Свой сервер' };
const COOLDOWN_LABEL = { exhausted: 'лимит исчерпан', temporary: 'временная ошибка', auth: 'ключ не принят' };

function nginxBanner(n) {
  if (!n.readable) return `<div class="banner info">${ic('info')}<span>Конфиг nginx недоступен приложению (${esc(n.path)}). Нужное значение client_max_body_size: <b>${n.requiredMb} МБ</b>. Проверьте вручную или запустите scripts/sync-nginx-limits.js на сервере.</span></div>`;
  if (n.ok) return `<div class="banner info">${ic('check')}<span>nginx согласован: пропускает ${n.unlimited ? 'любой размер' : `${n.nginxMb} МБ`} (нужно ${n.requiredMb} МБ).</span></div>`;
  return `<div class="banner err">${ic('error')}<span>nginx пропускает ${n.nginxMb} МБ, а нужно ${n.requiredMb} МБ: большие загрузки будут обрываться. На сервере: <b>node src/scripts/sync-nginx-limits.js --write --reload</b></span></div>`;
}

function providerRow(p) {
  const tag = !p.configured ? '<span class="tag">не настроен</span>'
    : p.cooldownUntil ? `<span class="tag warn">пауза: ${COOLDOWN_LABEL[p.cooldownKind] || p.cooldownKind}</span>`
      : '<span class="tag ok">работает</span>';
  const st = p.stats || {};
  const counts = p.name === 'local' ? `задач на сервере: ${fmtNum(st.local || 0)}` : `успешно ${fmtNum(st.ok || 0)} · ошибок ${fmtNum(st.failed || 0)} · лимит исчерпан ${fmtNum(st.exhausted || 0)}`;
  return `
    <div class="row-item" style="align-items:flex-start;flex-direction:column;gap:4px">
      <div style="display:flex;gap:8px;align-items:center;width:100%"><b style="flex:1">${p.position ? `${p.position}. ` : ''}${PROVIDER_LABEL[p.name] || esc(p.name)}</b>${tag}</div>
      <small style="color:var(--hint)">${counts}</small>
      ${p.cooldownUntil ? `<small style="color:var(--hint)">Пропускается до ${fmtDate(p.cooldownUntil)}</small>` : ''}
      ${p.lastError ? `<small style="color:var(--danger)">${esc(p.lastError.message)}</small>` : ''}
    </div>`;
}

function renderLimits(content) {
  const holder = document.createElement('div');
  holder.className = 'stack';
  content.appendChild(holder);

  loadInto(holder, () => api.admin.limits(), (data) => {
    const groups = ['upload', 'economy'].map((g) => ({ g, items: data.items.filter((i) => i.group === g) }));
    holder.innerHTML = `
      ${nginxBanner(data.nginx)}
      <div class="card"><p>Значения из админки важнее .env и действуют сразу, без перезапуска. «Сбросить» возвращает значение из .env. Если лимиты не помещаются в nginx, они не сохранятся.</p></div>
      ${groups.map(({ g, items }) => `
        <div class="card">
          <h3>${GROUP_TITLE[g]}</h3>
          ${items.map((i) => `
            <div class="field" data-limit="${i.key}">
              <span class="lab"><span>${esc(i.label)}</span><span>${i.overridden ? '<span class="tag acc">изменено</span> ' : ''}${i.overridden ? `<button class="link-btn" data-reset="${i.key}">Сбросить</button>` : ''}</span></span>
              <input type="number" inputmode="numeric" min="${i.min}" max="${i.max}" step="1" value="${i.value}" data-orig="${i.value}" aria-label="${esc(i.label)}">
              <small style="color:var(--hint)">.env ${esc(i.env)}: ${fmtNum(i.baseValue)} · допустимо ${fmtNum(i.min)}-${fmtNum(i.max)}</small>
            </div>`).join('')}
        </div>`).join('')}
      <button class="btn" id="limits-save">Сохранить</button>

      <div class="card">
        <h3>Конвертация: облако и свой сервер</h3>
        <p class="note">Порядок: провайдеры по номерам, затем свой сервер. Когда у провайдера кончаются лимиты, он на время отключается автоматически. Порядок и ключи задаются в .env (CONVERT_PROVIDERS, CLOUDCONVERT_API_KEY, ILOVEPDF_SECRET_KEY).</p>
        <div class="profile-detail">${data.providers.map(providerRow).join('')}</div>
        <button class="btn alt" id="providers-reset">Сбросить паузы провайдеров</button>
      </div>`;

    $('#limits-save', holder).onclick = async (e) => {
      const values = {};
      $$('[data-limit]', holder).forEach((field) => {
        const input = field.querySelector('input');
        if (input.value !== input.dataset.orig) values[field.dataset.limit] = Number(input.value);
      });
      if (!Object.keys(values).length) return toast('Нет изменений');
      e.currentTarget.disabled = true;
      try {
        await api.admin.saveLimits(values);
        toast('Лимиты сохранены');
        haptic('success');
        holder.remove();
        renderLimits(content);
      } catch (err) {
        toast(err.message);
        haptic('error');
        e.currentTarget.disabled = false;
      }
      return undefined;
    };
    $$('[data-reset]', holder).forEach((b) => {
      b.onclick = async () => {
        try {
          await api.admin.saveLimits({ [b.dataset.reset]: null });
          holder.remove();
          renderLimits(content);
        } catch (err) { toast(err.message); }
      };
    });
    $('#providers-reset', holder).onclick = async () => {
      try { await api.admin.resetProviders(); toast('Паузы сброшены'); holder.remove(); renderLimits(content); } catch (err) { toast(err.message); }
    };
  });
}

/* ------------------------------------------------------------------ отзывы */

const fbFilter = { status: '' };

function renderFeedback(content) {
  content.innerHTML = `${chips([['', 'Все'], ['new', 'Новые'], ['answered', 'Отвеченные']], fbFilter.status, 'fbs')}<div id="fb-body" class="stack"></div>`;
  const body = $('#fb-body', content);
  const draw = () => loadInto(body, () => api.admin.feedback({ status: fbFilter.status, limit: 40 }), (res) => {
    body.innerHTML = res.items.length ? `<div class="list">${res.items.map((f) => {
      const last = f.messages[f.messages.length - 1];
      return `<button class="user-crm-card" data-fb="${f.id}">
        <div class="header"><div class="name">#${f.id} ${esc(f.name)} <span class="hint">${esc(f.username || '')}</span></div>
          <span class="tag ${f.status === 'new' ? 'warn' : 'ok'}">${f.status === 'new' ? 'Новое' : 'Отвечено'}</span></div>
        <div style="font-size:14px">${esc((last?.text || '').slice(0, 160))}</div>
        <div class="info-row"><span>${fmtDate(f.updatedAt)}</span><span>Сообщений: <b>${f.messages.length}</b></span></div>
      </button>`;
    }).join('')}</div>` : '<div class="empty">Отзывов нет.</div>';
    $$('[data-fb]', body).forEach((b) => { b.onclick = () => openFeedback(b.dataset.fb); });
  });
  $$('[data-fbs]', content).forEach((b) => { b.onclick = () => { fbFilter.status = b.dataset.fbs; $$('[data-fbs]', content).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); draw(); }; });
  draw();
}

function openFeedback(id) {
  pushScreen('Отзыв', (content) => {
    const holder = document.createElement('div');
    holder.className = 'stack';
    content.appendChild(holder);
    loadInto(holder, () => api.admin.feedbackItem(id), (f) => renderFeedbackThread(holder, f));
  });
}

function renderFeedbackThread(content, f) {
  content.innerHTML = `
    <div class="card">
      <h3>${esc(f.name)} <span style="color:var(--hint);font-weight:400">${esc(f.username || '')}</span></h3>
      <div class="thread">
        ${f.messages.map((m) => `<div class="bubble ${m.from === 'admin' ? 'admin' : 'user'}">${esc(m.text)}<small>${m.from === 'admin' ? 'Вы' : 'Пользователь'} · ${fmtDate(m.at)}</small></div>`).join('')}
      </div>
    </div>
    <div class="card">
      <div class="param-group">
        <label class="param-label" for="reply-text">Ваш ответ</label>
        <textarea id="reply-text" rows="4" maxlength="3000" placeholder="Введите ответ…"></textarea>
        <div class="char-count" id="reply-count">0 / 3000</div>
      </div>
    </div>
    <button class="btn" id="send-reply">${ic('send')} Отправить пользователю</button>`;

  $('#reply-text', content).addEventListener('input', (e) => { $('#reply-count', content).textContent = `${e.target.value.length} / 3000`; });
  $('#send-reply', content).onclick = async (e) => {
    const text = $('#reply-text', content).value.trim();
    if (!text) return toast('Введите текст ответа');
    e.currentTarget.disabled = true;
    try {
      const updated = await api.admin.reply(f.id, text);
      haptic('success');
      toast('Ответ отправлен пользователю в чат бота');
      renderFeedbackThread(content, updated);
    } catch (err) {
      haptic('error');
      toast(err.message, 6000);
      e.currentTarget.disabled = false;
    }
  };
}

/* ------------------------------------------------------------------ рассылка */

function renderBroadcast(content) {
  const holder = document.createElement('div');
  holder.className = 'stack';
  content.appendChild(holder);
  let timer = null;

  loadInto(holder, () => api.admin.broadcast(), ({ audiences, status }) => {
    holder.innerHTML = `
      <div id="bc-status"></div>
      <div class="card">
        <h3>Новая рассылка</h3>
        <p>Сообщение уйдёт пользователям бота в личные сообщения. Те, кто заблокировал бота, будут отмечены в списке пользователей.</p>
        <div class="param-group" style="margin-top:8px">
          <label class="param-label" for="bc-audience">Аудитория</label>
          <select id="bc-audience">${Object.entries(audiences).map(([k, a]) => `<option value="${k}">${esc(a.label)} (${fmtNum(a.count)})</option>`).join('')}</select>
        </div>
        <div class="param-group" style="margin-top:8px">
          <label class="param-label" for="bc-text">Текст сообщения</label>
          <textarea id="bc-text" rows="5" maxlength="3500" placeholder="Введите текст рассылки…"></textarea>
          <div class="char-count" id="bc-count">0 / 3500</div>
        </div>
        <button class="btn" id="bc-send" style="margin-top:8px">${ic('send')} Отправить</button>
      </div>`;

    const drawStatus = (s) => {
      const el = $('#bc-status', holder);
      if (!el || !s) return;
      const done = s.status === 'done';
      const pct = s.total ? Math.round(((s.sent + s.failed) / s.total) * 100) : 100;
      el.innerHTML = `<div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center"><h3>${done ? 'Рассылка завершена' : 'Рассылка идёт…'}</h3><span class="tag ${done ? 'ok' : 'acc'}">${pct}%</span></div>
        <div class="progress"><div style="width:${pct}%"></div></div>
        <div class="kv"><span>Доставлено</span><span>${fmtNum(s.sent)}</span></div>
        <div class="kv"><span>Не доставлено</span><span>${fmtNum(s.failed)}</span></div>
        <div class="kv"><span>Новых блокировок</span><span>${fmtNum(s.blocked)}</span></div>
        <p class="note">«${esc(s.preview)}»</p></div>`;
    };

    const poll = () => {
      clearInterval(timer);
      timer = setInterval(async () => {
        if (!holder.isConnected) { clearInterval(timer); return; }
        try {
          const res = await api.admin.broadcast();
          drawStatus(res.status);
          if (res.status?.status === 'done') { clearInterval(timer); $('#bc-send', holder).disabled = false; }
        } catch (err) { /* следующая попытка через секунду */ }
      }, 1000);
    };
    if (status) { drawStatus(status); if (status.status === 'running') { $('#bc-send', holder).disabled = true; poll(); } }

    $('#bc-text', holder).addEventListener('input', (e) => { $('#bc-count', holder).textContent = `${e.target.value.length} / 3500`; });
    $('#bc-send', holder).onclick = async () => {
      const text = $('#bc-text', holder).value.trim();
      const audience = $('#bc-audience', holder).value;
      if (!text) return toast('Введите текст рассылки');
      const count = audiences[audience].count;
      if (!(await confirmSheet({ title: `Отправить ${fmtNum(count)} пользователям?`, text: `«${text.slice(0, 120)}${text.length > 120 ? '…' : ''}»`, confirmLabel: 'Отправить' }))) return;
      try {
        const s = await api.admin.startBroadcast(text, audience);
        $('#bc-send', holder).disabled = true;
        $('#bc-text', holder).value = '';
        drawStatus(s);
        poll();
        toast('Рассылка запущена');
      } catch (err) { toast(err.message); }
    };
  });

  const screen = state.stack[state.stack.length - 1];
  if (screen) screen.onClose = () => clearInterval(timer);
}

/* ------------------------------------------------------------------ контент игр */

function renderContent(content) {
  const holder = document.createElement('div');
  holder.className = 'stack';
  content.appendChild(holder);
  loadInto(holder, () => api.admin.content(), (lists) => {
    holder.innerHTML = `
      <div class="card"><p>Словари, из которых бот берёт города, слова и задания для игр. Правки применяются сразу, без перезапуска бота.</p></div>
      <div class="list">${lists.map((l) => `<button class="li" data-list="${l.key}">${ic('list')}<span class="gr"><b>${esc(l.label)}</b><small>${fmtNum(l.count)} элементов</small></span>${ic('next')}</button>`).join('')}</div>`;
    $$('[data-list]', holder).forEach((b) => { b.onclick = () => openContentEdit(b.dataset.list); });
  });
}

function openContentEdit(key) {
  pushScreen('Список', (content) => {
    const holder = document.createElement('div');
    holder.className = 'stack';
    content.appendChild(holder);
    loadInto(holder, () => api.admin.contentItem(key), (data) => {
      holder.innerHTML = `
        <div class="card">
          <h3>${esc(data.label)}</h3>
          <p>Каждый элемент - с новой строки. Пустые строки и повторы будут удалены.</p>
          <textarea id="list-text" rows="14" spellcheck="false">${esc(data.items.join('\n'))}</textarea>
          <div class="char-count" id="list-count"></div>
        </div>
        <button class="btn" id="save-list">Сохранить</button>`;
      const area = $('#list-text', holder);
      const count = () => {
        const n = new Set(area.value.split('\n').map((s) => s.trim()).filter(Boolean)).size;
        $('#list-count', holder).textContent = `Элементов: ${n}`;
      };
      count();
      area.addEventListener('input', count);
      $('#save-list', holder).onclick = async (e) => {
        const items = area.value.split('\n').map((s) => s.trim()).filter(Boolean);
        if (!items.length) return toast('Список не может быть пустым');
        if (items.some((s) => s.length > 200)) return toast('Элемент длиннее 200 символов');
        e.currentTarget.disabled = true;
        try {
          const res = await api.admin.saveContent(key, items);
          toast(`Сохранено: ${fmtNum(res.count)}`);
          haptic('success');
          popScreen();
          refreshTop();
        } catch (err) { toast(err.message); e.currentTarget.disabled = false; }
      };
    });
  });
}

/* ------------------------------------------------------------------ журнал действий */

function renderAudit(content) {
  const holder = document.createElement('div');
  holder.className = 'stack';
  content.appendChild(holder);
  loadInto(holder, () => api.admin.audit({ limit: 50 }), (res) => {
    holder.innerHTML = res.items.length ? `<div class="card">${res.items.map((a) => `
      <div class="kv"><span>${esc(ACTION_LABEL[a.action] || a.action)}${a.target ? ` · ${esc(a.target)}` : ''}<br><small class="note">Админ ${a.adminId}</small></span><span>${fmtDate(a.at)}</span></div>`).join('')}</div>` : '<div class="empty">Записей пока нет.</div>';
  });
}

