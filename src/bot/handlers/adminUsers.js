const { Markup } = require('telegraf');
const { isAdminId } = require('../../utils/admins');
const { getAllUsers } = require('../../utils/userStore');
const { peekBalance } = require('../../utils/economyStore');
const { escapeHtml, formatDateTime, formatNumber, truncate } = require('../../utils/textFormat');
const { getViewState, render, pageCount, clampPage, pagerRow } = require('./adminUi');

const USERS_PER_PAGE = 8;
const VIEW_KEY = 'adminUsersView';

const SORTS = [
  { id: 'activity', label: 'по активности', compare: (a, b) => new Date(b.lastSeenAt) - new Date(a.lastSeenAt) },
  { id: 'registration', label: 'по регистрации', compare: (a, b) => new Date(b.firstSeenAt) - new Date(a.firstSeenAt) },
  { id: 'actions', label: 'по действиям', compare: (a, b) => (b.actionsCount || 0) - (a.actionsCount || 0) },
  { id: 'operations', label: 'по операциям', compare: (a, b) => (b.operationsCount || 0) - (a.operationsCount || 0) },
];

// Telegram не умеет красить текст, поэтому "цвет" роли передаётся цветным маркером:
// красный - админ, розовый - Premium, белый - обычный пользователь.
const ROLES = {
  admin: { marker: '🔴', label: 'Админ' },
  premium: { marker: '🩷', label: 'Premium' },
  default: { marker: '⚪', label: 'Default' },
};

function roleOf(user) {
  if (isAdminId(user.id)) return ROLES.admin;
  // Premium - выдан вручную (бессрочно / до даты) ИЛИ оплачен (Stars-подписка / подтверждённая заявка на банку).
  const now = Date.now();
  if (user.roleOverride === 'premium' || (user.premiumUntil > now) || (user.premiumGrantUntil > now)) return ROLES.premium;
  return ROLES.default;
}

function formatUser(user, index) {
  const role = roleOf(user);
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ') || 'без имени';
  const username = user.username ? `@${escapeHtml(user.username)}` : 'нет username';

  return [
    `${index}. ${role.marker} <b>${escapeHtml(truncate(fullName, 40))}</b> · ${username}`,
    `🆔 <code>${user.id}</code> · Роль: <b>${role.label}</b>`,
    `📅 Регистрация: ${formatDateTime(user.firstSeenAt)}`,
    `🕒 Активность: ${formatDateTime(user.lastSeenAt)}`,
    `⚡ Действий: <b>${user.actionsCount || 0}</b> · 🛠 Операций: <b>${user.operationsCount || 0}</b>`,
    `💰 Баланс: <b>${formatNumber(peekBalance(user.id))}</b>`,
    ...(user.blockedBot ? [`🚫 <b>Заблокировал бота</b> (с ${formatDateTime(user.blockedAt)})`] : []),
  ].join('\n');
}

async function showUsers(ctx, requestedPage) {
  const state = getViewState(ctx, VIEW_KEY, { sort: 'activity', page: 0 });
  const sort = SORTS.find((s) => s.id === state.sort) || SORTS[0];

  const users = [...getAllUsers()].sort(sort.compare);
  state.page = clampPage(requestedPage ?? state.page, users.length, USERS_PER_PAGE);

  const counts = users.reduce((acc, u) => {
    acc[roleOf(u) === ROLES.admin ? 'admin' : (roleOf(u) === ROLES.premium ? 'premium' : 'default')] += 1;
    return acc;
  }, { admin: 0, premium: 0, default: 0 });
  const totalActions = users.reduce((sum, u) => sum + (u.actionsCount || 0), 0);
  const totalOperations = users.reduce((sum, u) => sum + (u.operationsCount || 0), 0);
  const blockedCount = users.filter((u) => u.blockedBot).length;

  const start = state.page * USERS_PER_PAGE;
  const pageUsers = users.slice(start, start + USERS_PER_PAGE);

  const text = [
    '👥 <b>Пользователи</b>',
    '',
    `Всего: <b>${users.length}</b> · ${ROLES.admin.marker} ${counts.admin} · ${ROLES.premium.marker} ${counts.premium} · ${ROLES.default.marker} ${counts.default}`,
    `⚡ Действий: ${totalActions} · 🛠 Операций: ${totalOperations}`,
    ...(blockedCount ? [`🚫 Заблокировали бота: ${blockedCount}`] : []),
    `Сортировка: ${sort.label} · стр. ${state.page + 1}/${pageCount(users.length, USERS_PER_PAGE)}`,
    '',
    pageUsers.length
      ? pageUsers.map((u, i) => formatUser(u, start + i + 1)).join('\n\n')
      : '<i>Пока нет данных - статистика собирается по мере использования бота.</i>',
    '',
    '<i>🔴 админ · 🩷 Premium · ⚪ обычный · 🚫 заблокировал бота</i>',
  ].join('\n');

  const rows = [];
  const pager = pagerRow('admin:users:p', state.page, users.length, USERS_PER_PAGE);
  if (pager.length) rows.push(pager);
  rows.push([Markup.button.callback(`🔃 Сортировка: ${sort.label}`, 'admin:users:sort')]);
  rows.push([Markup.button.callback('⬅ Назад', 'settings:admin_panel')]);

  await render(ctx, text, Markup.inlineKeyboard(rows));
}

function register(bot, guarded) {
  bot.action('admin:users', guarded((ctx) => showUsers(ctx, 0)));
  bot.action(/^admin:users:p:(\d+)$/, guarded((ctx) => showUsers(ctx, Number(ctx.match[1]))));
  bot.action('admin:users:sort', guarded(async (ctx) => {
    const state = getViewState(ctx, VIEW_KEY, { sort: 'activity', page: 0 });
    const next = SORTS[(SORTS.findIndex((s) => s.id === state.sort) + 1) % SORTS.length];
    state.sort = next.id;
    await showUsers(ctx, 0);
  }));
}

module.exports = { register, showUsers };
