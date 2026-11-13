const { Markup } = require('telegraf');
const errorLog = require('../../utils/errorLogStore');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../utils/session');
const { escapeHtml, formatDateTime, truncate } = require('../../utils/textFormat');
const { getViewState, render, pageCount, clampPage, pagerRow, chunk } = require('./adminUi');

const ERRORS_PER_PAGE = 5;
const GROUPS_PER_PAGE = 6;
const VIEW_KEY = 'adminErrorsView';
const SEARCH_TOOL = 'adminErrorSearch';
const MAX_STACK_SHOWN = 3400; // запас под лимит сообщения Telegram (4096) с учётом разметки

const DEFAULT_VIEW = { module: null, status: null, query: null, mode: 'list', page: 0 };

const STATUS_LABELS = {
  [errorLog.STATUS_NEW]: 'Не обработана',
  [errorLog.STATUS_DONE]: 'Обработана',
};
const STATUS_ICONS = { [errorLog.STATUS_NEW]: '🔴', [errorLog.STATUS_DONE]: '🟢' };

function view(ctx) {
  return getViewState(ctx, VIEW_KEY, DEFAULT_VIEW);
}

function filterOf(state) {
  return { module: state.module, status: state.status, query: state.query };
}

function describeFilters(state) {
  const parts = [
    `модуль: <b>${state.module || 'Все'}</b>`,
    `статус: <b>${state.status ? STATUS_LABELS[state.status] : 'Все'}</b>`,
  ];
  if (state.query) parts.push(`поиск: <b>«${escapeHtml(truncate(state.query, 30))}»</b>`);
  return parts.join(' · ');
}

function filterButtons(state) {
  return [
    [
      Markup.button.callback(`📦 Модуль: ${state.module || 'Все'}`, 'admin:err:mod'),
      Markup.button.callback(`📌 Статус: ${state.status ? STATUS_LABELS[state.status] : 'Все'}`, 'admin:err:st'),
    ],
    [
      state.query
        ? Markup.button.callback(`🔎 Сбросить поиск`, 'admin:err:q:clear')
        : Markup.button.callback('🔎 Поиск', 'admin:err:q'),
      Markup.button.callback(state.mode === 'groups' ? '📋 Список' : '🧩 Группы', 'admin:err:mode'),
    ],
  ];
}

function formatEntry(e) {
  return [
    `<b>#${e.id}</b>`,
    `👤 Пользователь: <code>${e.userId ?? '-'}</code>`,
    `📦 Модуль: ${escapeHtml(e.module)}`,
    `🏷 Тип: ${escapeHtml(e.type)}`,
    `💬 Сообщение: <code>${escapeHtml(truncate(e.message, 160))}</code>`,
    `🕒 Время: ${formatDateTime(e.createdAt)}`,
    `${STATUS_ICONS[e.status]} Статус: ${STATUS_LABELS[e.status]}`,
  ].join('\n');
}

async function showErrors(ctx, requestedPage) {
  const state = view(ctx);
  if (state.mode === 'groups') {
    await showGroups(ctx, requestedPage);
    return;
  }

  const entries = errorLog.queryErrors(filterOf(state));
  state.page = clampPage(requestedPage ?? state.page, entries.length, ERRORS_PER_PAGE);
  const start = state.page * ERRORS_PER_PAGE;
  const pageEntries = entries.slice(start, start + ERRORS_PER_PAGE);
  const newCount = entries.filter((e) => e.status === errorLog.STATUS_NEW).length;

  const text = [
    '🧾 <b>Журнал ошибок</b>',
    '',
    describeFilters(state),
    `Найдено: <b>${entries.length}</b> (не обработано: ${newCount}) · стр. ${state.page + 1}/${pageCount(entries.length, ERRORS_PER_PAGE)}`,
    `<i>Записи старше ${errorLog.RETENTION_DAYS} дней удаляются автоматически.</i>`,
    '',
    pageEntries.length ? pageEntries.map(formatEntry).join('\n\n') : '<i>Ошибок по этим фильтрам нет 🎉</i>',
  ].join('\n');

  const rows = [];
  if (pageEntries.length) {
    rows.push(...chunk(pageEntries.map((e) => Markup.button.callback(`🔍 #${e.id}`, `admin:err:v:${e.id}`)), 3));
  }
  const pager = pagerRow('admin:err:p', state.page, entries.length, ERRORS_PER_PAGE);
  if (pager.length) rows.push(pager);
  rows.push(...filterButtons(state));
  rows.push([Markup.button.callback('🗑 Очистить всё', 'admin:err:clearask')]);
  rows.push([Markup.button.callback('⬅ Назад', 'settings:admin_panel')]);

  await render(ctx, text, Markup.inlineKeyboard(rows));
}

async function showGroups(ctx, requestedPage) {
  const state = view(ctx);
  const groups = errorLog.groupErrors(filterOf(state));
  state.page = clampPage(requestedPage ?? state.page, groups.length, GROUPS_PER_PAGE);
  const start = state.page * GROUPS_PER_PAGE;
  const pageGroups = groups.slice(start, start + GROUPS_PER_PAGE);

  const lines = pageGroups.map((g, i) => [
    `<b>${start + i + 1}. ×${g.count}</b> · ${escapeHtml(g.module)} · ${escapeHtml(g.type)}`,
    `💬 <code>${escapeHtml(truncate(g.message, 120))}</code>`,
    `👥 Пользователей: ${g.usersCount} · 🔴 Не обработано: ${g.newCount} из ${g.count}`,
    `🕒 Последняя: ${formatDateTime(g.lastAt)}`,
  ].join('\n'));

  const text = [
    '🧩 <b>Группы одинаковых ошибок</b>',
    '',
    describeFilters(state),
    `Групп: <b>${groups.length}</b> · стр. ${state.page + 1}/${pageCount(groups.length, GROUPS_PER_PAGE)}`,
    '<i>Ошибки с одним модулем, типом и текстом (без учёта чисел и путей) считаются одной группой.</i>',
    '',
    lines.length ? lines.join('\n\n') : '<i>Ошибок по этим фильтрам нет 🎉</i>',
  ].join('\n');

  const rows = [];
  if (pageGroups.length) {
    rows.push(...chunk(pageGroups.map((g, i) => Markup.button.callback(`🔍 ${start + i + 1} · ×${g.count}`, `admin:err:g:${g.key}`)), 3));
  }
  const pager = pagerRow('admin:err:p', state.page, groups.length, GROUPS_PER_PAGE);
  if (pager.length) rows.push(pager);
  rows.push(...filterButtons(state));
  rows.push([Markup.button.callback('⬅ Назад', 'settings:admin_panel')]);

  await render(ctx, text, Markup.inlineKeyboard(rows));
}

async function showEntry(ctx, id) {
  const e = errorLog.getErrorById(id);
  if (!e) {
    await render(ctx, '⚠️ Запись не найдена (возможно, уже удалена).', Markup.inlineKeyboard([[Markup.button.callback('⬅ К списку', 'admin:errors')]]));
    return;
  }

  const similar = errorLog.groupErrors({}).find((g) => g.key === e.fingerprint);
  const text = [
    `🧾 <b>Ошибка #${e.id}</b>`,
    '',
    `👤 Пользователь: <code>${e.userId ?? '-'}</code>`,
    `📦 Модуль: ${escapeHtml(e.module)}`,
    `🏷 Тип: ${escapeHtml(e.type)}`,
    `🕒 Время: ${formatDateTime(e.createdAt)}`,
    `${STATUS_ICONS[e.status]} Статус: ${STATUS_LABELS[e.status]}`,
    similar ? `🔁 Повторений: <b>${similar.count}</b> (${similar.usersCount} польз.)` : '',
    e.context?.callback ? `🔘 Кнопка: <code>${escapeHtml(e.context.callback)}</code>` : '',
    e.context?.updateType ? `📨 Апдейт: ${escapeHtml(e.context.updateType)}` : '',
    '',
    `💬 <code>${escapeHtml(truncate(e.message, 400))}</code>`,
  ].filter((line) => line !== '').join('\n');

  const toggle = e.status === errorLog.STATUS_NEW
    ? Markup.button.callback('✅ Обработана', `admin:err:done:${e.id}`)
    : Markup.button.callback('↩️ Вернуть в необработанные', `admin:err:undo:${e.id}`);

  await render(ctx, text, Markup.inlineKeyboard([
    [Markup.button.callback('📜 Stack Trace', `admin:err:stack:${e.id}`)],
    [toggle],
    [Markup.button.callback('🧩 Все такие ошибки', `admin:err:g:${e.fingerprint}`)],
    [Markup.button.callback('🗑 Удалить', `admin:err:del:${e.id}`)],
    [Markup.button.callback('⬅ К списку', 'admin:errors')],
  ]));
}

function stackText(title, entry) {
  const stack = entry?.stack || 'Stack Trace для этой ошибки не сохранён.';
  const shown = stack.length > MAX_STACK_SHOWN ? `${stack.slice(0, MAX_STACK_SHOWN)}\n...(обрезано)` : stack;
  return `📜 <b>${title}</b>\n\n<pre>${escapeHtml(shown)}</pre>`;
}

async function showStack(ctx, id) {
  const e = errorLog.getErrorById(id);
  if (!e) {
    await showEntry(ctx, id);
    return;
  }
  await render(ctx, stackText(`Stack Trace · ошибка #${e.id}`, e), Markup.inlineKeyboard([
    [Markup.button.callback('⬅ К ошибке', `admin:err:v:${e.id}`)],
  ]));
}

async function showGroup(ctx, key) {
  const group = errorLog.groupErrors({}).find((g) => g.key === key);
  if (!group) {
    await render(ctx, '⚠️ Группа не найдена (возможно, ошибки уже удалены).', Markup.inlineKeyboard([[Markup.button.callback('⬅ К списку', 'admin:errors')]]));
    return;
  }

  const text = [
    `🧩 <b>Группа ошибок ×${group.count}</b>`,
    '',
    `📦 Модуль: ${escapeHtml(group.module)}`,
    `🏷 Тип: ${escapeHtml(group.type)}`,
    `🔁 Повторений: <b>${group.count}</b>`,
    `👥 Затронуто пользователей: ${group.usersCount}`,
    `🔴 Не обработано: ${group.newCount} из ${group.count}`,
    `🕐 Первая: ${formatDateTime(group.firstAt)}`,
    `🕒 Последняя: ${formatDateTime(group.lastAt)} (#${group.lastId})`,
    '',
    `💬 <code>${escapeHtml(truncate(group.message, 400))}</code>`,
  ].join('\n');

  await render(ctx, text, Markup.inlineKeyboard([
    [Markup.button.callback('📜 Stack Trace (последней)', `admin:err:gstack:${key}`)],
    [Markup.button.callback('✅ Все обработаны', `admin:err:gdone:${key}`)],
    [Markup.button.callback('🔍 Открыть последнюю', `admin:err:v:${group.lastId}`)],
    [Markup.button.callback('🗑 Удалить группу', `admin:err:gdel:${key}`)],
    [Markup.button.callback('⬅ К списку', 'admin:errors')],
  ]));
}

async function showModulePicker(ctx) {
  const state = view(ctx);
  const buttons = [
    Markup.button.callback(`${state.module ? '' : '✅ '}Все`, 'admin:err:mod:all'),
    ...errorLog.ERROR_MODULES.map((m) => Markup.button.callback(`${state.module === m ? '✅ ' : ''}${m}`, `admin:err:mod:${m}`)),
  ];
  const rows = chunk(buttons, 2);
  rows.push([Markup.button.callback('⬅ Назад', 'admin:errors')]);

  await render(ctx, '📦 <b>Фильтр по модулям</b>\n\nПоказывать ошибки только выбранного раздела бота:', Markup.inlineKeyboard(rows));
}

async function startSearch(ctx) {
  setAwaitingInput(ctx, SEARCH_TOOL, 'awaitQuery', {});
  await render(
    ctx,
    '🔎 <b>Поиск по журналу</b>\n\nОтправьте текст для поиска: часть сообщения, ID ошибки (#1042), ID пользователя, модуль или тип.',
    Markup.inlineKeyboard([[Markup.button.callback('⬅ Назад', 'admin:err:q:cancel')]]),
  );
}

/** Делегируется из tools/settings/adminErrorSearch.js - textInputRouter находит обработчик по TOOL_NAME. */
async function handleSearchText(ctx, text) {
  const awaiting = getAwaitingInput(ctx);
  if (!awaiting || awaiting.tool !== SEARCH_TOOL) return;

  clearAwaitingInput(ctx);
  const query = String(text || '').trim().slice(0, 100);
  const state = view(ctx);
  state.query = query || null;
  state.page = 0;

  await showErrors(ctx, 0);
}

function register(bot, guarded) {
  const stateful = (fn) => guarded(async (ctx) => {
    await fn(ctx);
  });

  bot.action('admin:errors', stateful((ctx) => showErrors(ctx, 0)));
  bot.action(/^admin:err:p:(\d+)$/, stateful((ctx) => showErrors(ctx, Number(ctx.match[1]))));

  bot.action('admin:err:mode', stateful(async (ctx) => {
    const state = view(ctx);
    state.mode = state.mode === 'groups' ? 'list' : 'groups';
    await showErrors(ctx, 0);
  }));

  bot.action('admin:err:mod', stateful(showModulePicker));
  bot.action(/^admin:err:mod:(\w+)$/, stateful(async (ctx) => {
    const value = ctx.match[1];
    const state = view(ctx);
    state.module = value === 'all' ? null : (errorLog.ERROR_MODULES.includes(value) ? value : state.module);
    await showErrors(ctx, 0);
  }));

  bot.action('admin:err:st', stateful(async (ctx) => {
    const state = view(ctx);
    const order = [null, errorLog.STATUS_NEW, errorLog.STATUS_DONE];
    state.status = order[(order.indexOf(state.status) + 1) % order.length];
    await showErrors(ctx, 0);
  }));

  bot.action('admin:err:q', stateful(startSearch));
  bot.action('admin:err:q:cancel', stateful(async (ctx) => {
    clearAwaitingInput(ctx);
    await showErrors(ctx);
  }));
  bot.action('admin:err:q:clear', stateful(async (ctx) => {
    view(ctx).query = null;
    await showErrors(ctx, 0);
  }));

  bot.action(/^admin:err:v:(\d+)$/, stateful((ctx) => showEntry(ctx, ctx.match[1])));
  bot.action(/^admin:err:stack:(\d+)$/, stateful((ctx) => showStack(ctx, ctx.match[1])));
  bot.action(/^admin:err:done:(\d+)$/, stateful(async (ctx) => {
    errorLog.setErrorStatus(ctx.match[1], errorLog.STATUS_DONE);
    await showEntry(ctx, ctx.match[1]);
  }));
  bot.action(/^admin:err:undo:(\d+)$/, stateful(async (ctx) => {
    errorLog.setErrorStatus(ctx.match[1], errorLog.STATUS_NEW);
    await showEntry(ctx, ctx.match[1]);
  }));
  bot.action(/^admin:err:del:(\d+)$/, stateful(async (ctx) => {
    errorLog.deleteError(ctx.match[1]);
    await showErrors(ctx);
  }));

  bot.action(/^admin:err:g:([0-9a-f]{8})$/, stateful((ctx) => showGroup(ctx, ctx.match[1])));
  bot.action(/^admin:err:gstack:([0-9a-f]{8})$/, stateful(async (ctx) => {
    const latest = errorLog.getLatestInGroup(ctx.match[1]);
    await render(ctx, stackText('Stack Trace · последняя ошибка группы', latest), Markup.inlineKeyboard([
      [Markup.button.callback('⬅ К группе', `admin:err:g:${ctx.match[1]}`)],
    ]));
  }));
  bot.action(/^admin:err:gdone:([0-9a-f]{8})$/, stateful(async (ctx) => {
    errorLog.setGroupStatus(ctx.match[1], errorLog.STATUS_DONE);
    await showGroup(ctx, ctx.match[1]);
  }));
  bot.action(/^admin:err:gdel:([0-9a-f]{8})$/, stateful(async (ctx) => {
    errorLog.deleteGroup(ctx.match[1]);
    await showErrors(ctx, 0);
  }));

  bot.action('admin:err:clearask', stateful((ctx) => render(
    ctx,
    `🗑 <b>Очистить весь журнал?</b>\n\nБудет удалено записей: <b>${errorLog.getErrorsCount()}</b>. Действие необратимо.`,
    Markup.inlineKeyboard([[
      Markup.button.callback('✅ Да, очистить', 'admin:errors:clear'),
      Markup.button.callback('❌ Отмена', 'admin:errors'),
    ]]),
  )));
  bot.action('admin:errors:clear', stateful(async (ctx) => {
    errorLog.clearErrors();
    await showErrors(ctx, 0);
  }));
}

module.exports = { register, showErrors, handleSearchText, SEARCH_TOOL };
