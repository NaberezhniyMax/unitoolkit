import { state, byId, uploadLimitMb, filesLimit, storageMin } from './state.js';
import { $, $$, esc, ic, fmtSize, extOf, copyText, debounce, avatarHtml, bindAvatars, statusBadgeHtml } from './util.js';
import { toast, openSheet, closeSheet, pushScreen, setMain, navigate, goTab } from './ui.js';
import { haptic, downloadFile } from './tg.js';
import { deepLink, openExternal } from './links.js';
import { api } from './api.js';
import { renderHelp } from './help.js';
import { allTasks, isActive, taskCard, bindTaskActions, openTaskDetail, openAllTasks, statusLabel, submitTask, resultBlock, bindResultBlock, expiryTipHtml, stamp } from './tasks.js';
import { CLIENT_TOOLS } from './clientTools.js';
import { detect } from './smart.js';
import { readClipboardText } from './clipboard.js';

/* Главная, каталог инструментов и экран запуска инструмента. */

const MB = 1048576;
let fileTarget = null; // куда добавлять файлы из системного диалога

/* ------------------------------------------------------------------ каталог / доступность */

export const categories = () => state.catalog.categories;

/** Как инструмент реально запускается сейчас: client (в браузере) | server (задача на сервере) | view (витрина с вкладками) | bot (в чате). */
export function runnerOf(tool) {
  if (tool.runner === 'client') return 'client';
  if (tool.runner === 'view') return 'view';
  if (tool.runner === 'fakechat') return 'fakechat';
  if (tool.runner === 'server') {
    const available = state.config?.serverTools;
    return available === null || available === undefined || available.includes(tool.id) ? 'server' : 'bot';
  }
  return 'bot';
}

export const isDisabled = (tool) => (state.config?.disabledTools || []).includes(tool.id);
const visibleTools = () => state.catalog.tools.filter((t) => !isDisabled(t));
const toolsOf = (cat) => visibleTools().filter((t) => t.cat === cat);

// Лимит зависит от тарифа пользователя (Premium выше); у инструмента может быть и свой, более строгий потолок.
const maxBytes = (tool) => Math.min(tool.maxMb || Infinity, uploadLimitMb()) * MB;

const kindIcon = (name) => {
  const ext = extOf(name);
  for (const cat of ['video', 'aud', 'img', 'doc']) {
    const formats = new Set(state.catalog.tools.filter((t) => t.cat === cat && t.formats).flatMap((t) => t.formats));
    if (formats.has(ext)) return cat;
  }
  return 'file';
};

/** Подходящие инструменты для файла с таким расширением (серверные первыми). */
function suggestTools(name) {
  const ext = extOf(name);
  const list = visibleTools().filter((t) => t.input === 'file' && (t.slots ? t.slots[0].formats : t.formats || []).includes(ext));
  const rank = (t) => (runnerOf(t) === 'server' ? 0 : 1);
  return list.sort((a, b) => rank(a) - rank(b)).slice(0, 8);
}

function toolRow(tool) {
  const runner = runnerOf(tool);
  const note = runner === 'bot' ? ' · в чате' : '';
  return `
    <button class="li" data-tool="${tool.id}">
      ${ic(tool.cat)}
      <span class="gr"><b>${esc(tool.name)}</b><small>${esc(tool.desc)}${note}</small></span>
      ${ic('next')}
    </button>`;
}

function openCategory(cat, card) {
  if (card) card.style.viewTransitionName = `morph-cat-${cat}`;
  navigate(() => {
    pushScreen(categories()[cat].n, (content) => {
      content.innerHTML = `<div class="list">${toolsOf(cat).map(toolRow).join('')}</div>`;
      $$('[data-tool]', content).forEach((b) => { b.onclick = () => openTool(b.dataset.tool); });
    });
    $('#screen-title').style.viewTransitionName = `morph-cat-${cat}`;
  });
  setTimeout(() => {
    if (card) card.style.viewTransitionName = '';
    $('#screen-title').style.viewTransitionName = '';
  }, 500);
}

/* ------------------------------------------------------------------ главная */

export function renderHome() {
  const cats = Object.keys(categories());
  const list = allTasks();
  const active = list.filter(isActive);
  const recent = list.slice(0, 3);
  const files = state.chatFiles;

  $('#main').innerHTML = `
    <div class="top">
      <div class="logo">Unitoolkit<span>.</span>${statusBadgeHtml(state.me, 'logo-crown')}</div>
      <button class="user" id="home-user" aria-label="Открыть профиль">${avatarHtml(state.me, 34)}<b>${esc(state.me?.name || 'Гость')}</b></button>
      <button class="icon-btn" id="home-help" aria-label="Помощь">${ic('help')}</button>
    </div>

    ${state.demo ? `<div class="banner info">${ic('info')}<span>Демо-режим: данные тестовые, сервер не подключён.</span></div>` : ''}

    <section class="smart" aria-label="Умное поле">
      <div class="smart-field">
        <textarea id="smart-input" rows="1" maxlength="2000" placeholder="Вставьте ссылку или текст - подскажу, что с ним сделать" autocomplete="off" spellcheck="false"></textarea>
        <button class="smart-btn" id="smart-paste" type="button" aria-label="Вставить из буфера">${ic('paste')}</button>
        <button class="smart-btn" id="smart-clear" type="button" aria-label="Очистить" hidden>${ic('close')}</button>
      </div>
      <div class="smart-out" id="smart-out" aria-live="polite"></div>
    </section>

    <div class="upload-zone" id="upload-zone">
      <div class="ic">${ic('upload')}</div>
      <h3>Загрузить файл</h3>
      <p>Выберите один или несколько файлов - предложим подходящие инструменты</p>
      <button class="btn" id="upload-btn">${ic('plus')} Выбрать файлы</button>
    </div>

    ${active.length ? `<h2>Активные задачи</h2><div class="list">${active.map(taskCard).join('')}</div>` : ''}

    <h2>Последние файлы из чата</h2>
    <div class="recent-files-scroll">
      ${files.length ? files.map((f, i) => `
        <button class="li" data-chat-file="${i}">
          <span class="ficon">${ic(kindIcon(f.name))}</span>
          <span class="gr"><b>${esc(f.name)}</b><small>${fmtSize(f.size)} · ещё ${f.leftMinutes} мин</small></span>
        </button>`).join('') : '<div class="empty" style="padding:12px 4px;text-align:left;min-width:200px">Файлов пока нет. Отправьте файл боту - он появится здесь.</div>'}
    </div>

    <h2>Категории</h2>
    <div class="cat-grid">
      ${cats.map((c) => `<button class="cat-card" data-cat="${c}">${ic(categories()[c].i)} ${categories()[c].n}</button>`).join('')}
    </div>

    <h2>Недавние задачи</h2>
    <div class="recent-list">
      ${recent.length ? recent.map((t) => `
        <button class="recent-item" data-task="${t.id}">
          <span class="ic">${ic(t.status === 'completed' ? 'check' : t.status === 'error' ? 'error' : 'clock')}</span>
          <span class="gr"><b>${esc(t.toolName)}</b><small>${esc(t.fileName)} · ${statusLabel(t.status)}</small></span>
          ${ic('next')}
        </button>`).join('') : '<div class="empty">Пока нет задач. Загрузите файл или выберите инструмент.</div>'}
      ${list.length > 3 ? `<button class="li" id="all-tasks-btn"><span class="gr"><b>Все задачи</b><small>${list.length} всего</small></span>${ic('next')}</button>` : ''}
    </div>`;

  const zone = $('#upload-zone');
  const pick = () => { fileTarget = { kind: 'home' }; prepareFileInput({ multiple: true, accept: '' }); $('#file-input').click(); };
  zone.onclick = (e) => { if (!e.target.closest('.btn')) pick(); };
  $('#upload-btn').onclick = pick;
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('drag');
    if (e.dataTransfer.files.length) handleHomeFiles(e.dataTransfer.files);
  });

  bindSmartInput();
  $('#home-help').onclick = () => pushScreen('Помощь', renderHelp);
  $('#home-user').onclick = () => goTab('profile');
  bindAvatars($('#main'));
  $$('[data-chat-file]', $('#main')).forEach((b) => { b.onclick = () => offerTools(files[Number(b.dataset.chatFile)], 'chat'); });
  $$('[data-cat]', $('#main')).forEach((b) => { b.onclick = () => openCategory(b.dataset.cat, b); });
  $$('[data-task]', $('#main')).forEach((b) => { b.onclick = () => openTaskDetail(b.dataset.task); });
  $('#all-tasks-btn')?.addEventListener('click', openAllTasks);
  bindTaskActions($('#main'));
}

let smartDraft = ''; // введённый текст переживает перерисовку главной (например, после обновления задач)

function bindSmartInput() {
  const input = $('#smart-input');
  const out = $('#smart-out');
  const clear = $('#smart-clear');
  if (!input) return;
  input.value = smartDraft;

  const autosize = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 140)}px`; };

  const paint = () => {
    smartDraft = input.value;
    clear.hidden = !input.value;
    autosize();
    const result = detect(input.value);
    const items = result.suggestions.filter((s) => { const t = byId(s.toolId); return t && !isDisabled(t); });
    if (!items.length) { out.innerHTML = ''; return; }
    out.innerHTML = `
      <div class="smart-kind"><span>Распознано:</span> <b>${esc(result.label)}</b></div>
      <div class="smart-list">
        ${items.slice(0, 6).map((s, i) => {
    const t = byId(s.toolId);
    return `<button class="sugg ${s.primary ? 'primary' : ''}" data-sugg="${i}" style="animation-delay:${i * 45}ms"><span class="gr"><b>${esc(t.name)}</b><small>${esc(s.why)}</small></span>${ic('next')}</button>`;
  }).join('')}
      </div>`;
    $$('[data-sugg]', out).forEach((b) => {
      b.onclick = () => {
        const s = items[Number(b.dataset.sugg)];
        haptic('light');
        openTool(s.toolId, [], s.prefill);
      };
    });
  };

  input.addEventListener('input', debounce(paint, 120));
  clear.onclick = () => { input.value = ''; paint(); input.focus(); };
  $('#smart-paste').onclick = async () => {
    const text = await readClipboardText();
    if (!text) return;
    input.value = text.slice(0, 2000);
    paint();
  };
  paint();
}

function handleHomeFiles(fileList) {
  const picked = [...fileList].slice(0, filesLimit());
  if (fileList.length > picked.length) toast(`За раз можно не больше ${filesLimit()} файлов - лишние пропущены`);
  const ok = [];
  for (const file of picked) {
    if (file.size > uploadLimitMb() * MB) { toast(`Файл «${file.name}» больше ${uploadLimitMb()} МБ`); continue; }
    ok.push(file);
  }
  if (!ok.length) return;
  if (ok.length === 1) return offerTools(ok[0], 'device');
  return offerBatchTools(ok);
}

/** Нижний лист для нескольких файлов: инструменты, которые принимают все выбранные форматы. */
function offerBatchTools(files) {
  const exts = [...new Set(files.map((f) => extOf(f.name)))];
  const common = visibleTools().filter((t) => {
    if (t.input !== 'file' || t.slots || runnerOf(t) !== 'server') return false;
    return exts.every((ext) => (t.formats || []).includes(ext));
  }).slice(0, 8);
  if (!common.length) return toast('Нет инструмента, который принимает все выбранные форматы. Выберите файлы одного типа.');
  const total = files.reduce((sum, f) => sum + f.size, 0);
  openSheet(`
    <h3>Выбрано файлов: ${files.length}</h3>
    <p>${fmtSize(total)} · каждый файл обработается отдельно</p>
    <div class="list">
      ${common.map((t) => `<button class="btn alt" data-pick-tool="${t.id}">${esc(t.name)}</button>`).join('')}
      <button class="btn ghost" data-close-sheet>Отмена</button>
    </div>`);
  $$('#sheet-pan [data-pick-tool]').forEach((b) => {
    b.onclick = () => {
      closeSheet();
      const tool = byId(b.dataset.pickTool);
      // Склейка принимает все файлы как один набор, остальные инструменты - по одному на каждый файл.
      openTool(tool.id, files.map((file) => ({ file, name: file.name, size: file.size })));
    };
  });
}

/** Нижний лист: что сделать с выбранным файлом. */
function offerTools(file, source) {
  const suggested = suggestTools(file.name);
  if (!suggested.length) return toast('Для этого типа файла нет подходящих инструментов.');
  openSheet(`
    <h3>${esc(file.name)}</h3>
    <p>${fmtSize(file.size)} · выберите действие</p>
    <div class="list">
      ${suggested.map((t) => `<button class="btn alt" data-pick-tool="${t.id}">${esc(t.name)}</button>`).join('')}
      <button class="btn ghost" data-close-sheet>Отмена</button>
    </div>`);
  $$('#sheet-pan [data-pick-tool]').forEach((b) => {
    b.onclick = () => {
      closeSheet();
      const entry = source === 'chat' ? { chat: file, name: file.name, size: file.size } : { file, name: file.name, size: file.size };
      openTool(b.dataset.pickTool, [entry]);
    };
  });
}

/* ------------------------------------------------------------------ вкладка «Инструменты» */

export function renderTools() {
  $('#main').innerHTML = `
    <div class="search">
      ${ic('search')}
      <input id="tool-search" type="search" placeholder="Поиск по инструментам и командам" autocomplete="off">
    </div>
    <h2>Категории</h2>
    <div class="cat-grid">
      ${Object.keys(categories()).map((c) => `<button class="cat-card" data-cat="${c}">${ic(categories()[c].i)} ${categories()[c].n}</button>`).join('')}
    </div>
    <div id="tools-list"></div>`;

  const listEl = $('#tools-list');
  const draw = (query = '') => {
    const q = query.trim().toLowerCase();
    const found = q
      ? visibleTools().filter((t) => [t.name, t.desc, categories()[t.cat].n, t.cmd, ...(t.synonyms || [])].filter(Boolean).join(' ').toLowerCase().includes(q))
      : visibleTools();
    listEl.innerHTML = found.length
      ? `<h2>${q ? 'Результаты поиска' : 'Все инструменты'}</h2><div class="list">${found.map(toolRow).join('')}</div>`
      : `<div class="empty">По запросу «${esc(q)}» ничего не найдено.</div>`;
    $$('[data-tool]', listEl).forEach((b) => { b.onclick = () => openTool(b.dataset.tool); });
  };
  $('#tool-search').addEventListener('input', debounce((e) => draw(e.target.value), 120));
  $$('[data-cat]', $('#main')).forEach((b) => { b.onclick = () => openCategory(b.dataset.cat, b); });
  draw();
}

/* ------------------------------------------------------------------ экран инструмента */

// Заготовка для следующего открываемого инструмента: { text?, url?, params? } - от умного поля на главной.
let pendingPrefill = null;

export function openTool(toolId, files = [], prefill = null) {
  const tool = byId(toolId);
  if (!tool) return toast('Инструмент не найден');
  pendingPrefill = prefill;
  state.toolFiles = tool.slots ? Array.from({ length: tool.slots.length }, (_, i) => files[i] || null) : files.slice();
  pushScreen(tool.name, (content) => renderTool(content, tool));
}

const toolHeader = (tool) => `
  <div class="tool-header">
    <span class="cat">${categories()[tool.cat].n}</span>
    <h2>${esc(tool.name)}</h2>
    <p style="color:var(--hint);font-size:14px;margin:0">${esc(tool.desc || '')}</p>
    ${tool.cmd ? `<p style="color:var(--hint);font-size:13px;margin:0">Команда в чате: <code>${esc(tool.cmd)}</code></p>` : ''}
  </div>`;

/** Подставляет в открытый инструмент текст/ссылку и параметры из заготовки. */
function applyPrefill(content, tool, prefill) {
  if (!prefill) return;
  const field = $('#tool-text', content) || $('#tool-url', content);
  const value = field?.id === 'tool-url' ? (prefill.url ?? prefill.text) : (prefill.text ?? prefill.url);
  if (field && value) field.value = value;
  Object.entries(prefill.params || {}).forEach(([key, v]) => {
    const def = tool.params?.find((p) => p.key === key);
    if (!def) return;
    if (def.type === 'toggle' && def.checkbox) { const box = $(`[data-pcheck="${key}"]`, content); if (box) box.checked = Boolean(v); } else if (def.type === 'toggle') $(`[data-ptoggle="${key}"]`, content)?.setAttribute('aria-pressed', String(Boolean(v)));
    else if (def.type === 'range') { const input = $(`[data-prange="${key}"]`, content); if (input) { input.value = v; input.oninput?.(); } } else if (def.type === 'text') { const input = $(`[data-ptext="${key}"]`, content); if (input) input.value = v; } else {
      $$(`[data-popt="${key}"], [data-pcombo-chip="${key}"]`, content).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === String(v))));
      const combo = $(`[data-pcombo="${key}"]`, content);
      if (combo) combo.value = v;
    }
  });
}

function renderTool(content, tool) {
  const runner = runnerOf(tool);
  const prefill = pendingPrefill;
  pendingPrefill = null;
  if (isDisabled(tool)) {
    content.innerHTML = `${toolHeader(tool)}<div class="banner err">${ic('error')}<span>Раздел временно отключён администратором.</span></div>`;
    return;
  }
  if (runner === 'client') return renderClientTool(content, tool, prefill);
  if (runner === 'view') return renderViewTool(content, tool);
  if (runner === 'fakechat') return import('./fakechat.js').then((m) => m.renderFakeChat(content, tool));
  if (runner === 'bot') return renderBotTool(content, tool);
  if (tool.instant) return renderInstantTool(content, tool);
  return renderServerTool(content, tool, prefill);
}

/* --- «получающие» инструменты (котик, факт, отмазка, Anycrap): результат сразу при входе --- */

const INSTANT_COOLDOWN_S = 5; // пауза между нажатиями «Обновить» на устройстве (на сервере есть свой лимит)
// Результат живёт, пока открыто приложение: повторный вход в инструмент показывает его без запроса.
// Новый запрос - только по кнопке «Обновить» или при новом запуске Mini App.
const instantCache = new Map(); // toolId -> task

function renderInstantTool(content, tool) {
  content.innerHTML = `
    ${toolHeader(tool)}
    <div id="inst-result" class="stack"></div>
    <div class="inst-actions" id="inst-actions"></div>`;
  const resultBox = $('#inst-result', content);
  const actions = $('#inst-actions', content);
  let task = instantCache.get(tool.id) || null;
  let busy = false;
  let cooldown = 0;
  let cooldownTimer = null;
  const alive = () => content.isConnected;

  const paintResult = (error) => {
    if (!alive()) return;
    if (busy && !task) { resultBox.innerHTML = '<div class="center-box" style="min-height:30vh"><div class="spinner"></div><p>Загружаем…</p></div>'; return; }
    if (error && !task) { resultBox.innerHTML = `<div class="banner err">${ic('error')}<span>${esc(error)}</span></div>`; return; }
    if (!task) { resultBox.innerHTML = ''; return; }
    if (task.status === 'error') { resultBox.innerHTML = `<div class="banner err">${ic('error')}<span>${esc(task.error || 'Не удалось выполнить')}</span></div>`; return; }
    // Файл-дубликат текста (synthetic) в предпросмотре не показываем: он нужен только кнопкам «Скачать» и «В чат».
    const view = { ...task, result: { ...task.result, files: (task.result?.files || []).filter((f) => !f.synthetic || f.kind) } };
    resultBox.innerHTML = `${resultBlock(view)}${error ? `<div class="banner err">${ic('error')}<span>${esc(error)}</span></div>` : ''}`;
    // resultBlock нумерует файлы по списку без synthetic - привязываем к тому же списку.
    bindResultBlock(resultBox, view);
  };

  const paintActions = () => {
    if (!alive()) return;
    const files = task?.result?.files || [];
    const live = task?.status === 'completed' && !task.filesExpired && files.length;
    const asFileDefault = localStorage.getItem('sendAsFile') === '1';
    actions.innerHTML = `
      <div class="row">
        <button class="btn" id="inst-refresh" ${busy || cooldown > 0 ? 'disabled' : ''}>${ic('retry')} ${busy ? 'Загружаем…' : cooldown > 0 ? `Обновить (${cooldown})` : 'Обновить'}</button>
        ${live ? `<button class="btn alt" id="inst-download">${ic('download')} Скачать</button>` : ''}
      </div>
      ${live ? `<button class="btn alt" id="inst-send">${ic('send')} Отправить в чат с ботом</button>
        <div class="inst-foot">
          <label class="check-row"><input type="checkbox" id="inst-asfile" ${asFileDefault ? 'checked' : ''}><span>Отправить как файл</span></label>
          ${expiryTipHtml(task)}
        </div>` : ''}`;

    $('#inst-refresh', actions)?.addEventListener('click', () => run());
    $('#inst-download', actions)?.addEventListener('click', () => {
      const f = files[0];
      downloadFile(f.url, f.name);
    });
    $('#inst-asfile', actions)?.addEventListener('change', (e) => { try { localStorage.setItem('sendAsFile', e.currentTarget.checked ? '1' : '0'); } catch (err) { /* без запоминания */ } });
    $('#inst-send', actions)?.addEventListener('click', async (e) => {
      const button = e.currentTarget;
      button.disabled = true;
      try { await api.sendTask(task.id, Boolean($('#inst-asfile', actions)?.checked)); toast('Отправлено в чат с ботом'); haptic('success'); } catch (err) { toast(err.message); haptic('error'); }
      button.disabled = false;
    });
  };

  const tickCooldown = () => {
    clearInterval(cooldownTimer);
    cooldownTimer = setInterval(() => {
      if (!alive()) { clearInterval(cooldownTimer); return; }
      cooldown -= 1;
      if (cooldown <= 0) { cooldown = 0; clearInterval(cooldownTimer); }
      paintActions();
    }, 1000);
  };

  async function run() {
    if (busy) return;
    busy = true;
    paintResult();
    paintActions();
    let error = null;
    try {
      let data = await api.instant(tool.id);
      // Инструмент дольше обычного - дожидаемся завершения задачи.
      for (let i = 0; i < 30 && data.task && isActive(data.task) && alive(); i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { setTimeout(resolve, 1000); });
        // eslint-disable-next-line no-await-in-loop
        data = { ...data, task: await api.task(data.task.id) };
      }
      task = stamp(data.task);
      if (task.status === 'completed') { instantCache.set(tool.id, task); haptic('success'); } else if (task.status === 'error') haptic('error');
    } catch (err) {
      error = err.message || 'Не удалось загрузить';
      haptic('error');
    }
    busy = false;
    if (!error) { cooldown = INSTANT_COOLDOWN_S; tickCooldown(); }
    paintResult(error);
    paintActions();
  }

  paintResult();
  paintActions();
  setMain(null);
  if (!task) run(); // первый вход за этот запуск приложения - выполняем сразу
}

/* --- инструмент работает в чате --- */

function renderBotTool(content, tool) {
  content.innerHTML = `
    ${toolHeader(tool)}
    <div class="card">
      <div style="display:flex;gap:10px;align-items:center">${ic('bot')}<h3>Работает в чате с ботом</h3></div>
      <p>Этот инструмент отправляет результат прямо в чат Telegram, поэтому его запускают из бота. Нажмите кнопку - бот сразу откроет нужный инструмент.</p>
    </div>`;
  setMain('Открыть в боте', () => deepLink(`t_${tool.id}`));
}

/* --- витрины (Steam, Epic Games): вкладки с готовыми данными, без запуска задачи --- */

const viewCache = new Map(); // "toolId:tab" -> { items, updatedAt }
const viewTab = new Map(); // toolId -> последняя открытая вкладка

function dealHtml(item) {
  const tag = item.upcoming ? '<span class="tag warn">Скоро</span>'
    : item.free ? '<span class="tag ok">Бесплатно</span>'
      : item.discount ? `<span class="tag ok">−${Number(item.discount) || 0}%</span>` : '';
  const price = !item.free && item.price ? `<b class="price">${esc(item.price)}</b>${item.oldPrice ? `<s class="old">${esc(item.oldPrice)}</s>` : ''}` : '';
  const safeUrl = /^https:\/\//.test(item.url || '') ? item.url : '';
  return `
    <button class="deal" ${safeUrl ? `data-url="${esc(safeUrl)}"` : 'disabled'}>
      <span class="gr"><b class="t">${esc(item.title)}</b>${item.note ? `<small>${esc(item.note)}</small>` : ''}</span>
      <span class="pr">${tag}${price}</span>
      ${safeUrl ? ic('ext') : ''}
    </button>`;
}

const SORT_OPTIONS = [
  { id: 'default', label: 'Как в магазине' },
  { id: 'priceAsc', label: 'Сначала дешёвые' },
  { id: 'priceDesc', label: 'Сначала дорогие' },
  { id: 'discount', label: 'Скидка %' },
  { id: 'name', label: 'По названию' },
];
const viewSort = new Map(); // toolId -> выбранная сортировка

// Выбор валюты (сейчас только Steam): грн или доллары. Запоминается между открытиями.
const CURRENCY_OPTIONS = [{ id: 'uah', label: '₴ грн' }, { id: 'usd', label: '$ USD' }];
const CURRENCY_TOOLS = new Set(['steam']);
const CURRENCY_KEY = 'view_currency_v1';
const viewCurrency = new Map(); // toolId -> 'uah' | 'usd'
function loadCurrency(toolId) {
  if (viewCurrency.has(toolId)) return viewCurrency.get(toolId);
  let saved = null;
  try { saved = localStorage.getItem(`${CURRENCY_KEY}:${toolId}`); } catch (err) { /* хранилище недоступно */ }
  const value = CURRENCY_OPTIONS.some((o) => o.id === saved) ? saved : 'uah';
  viewCurrency.set(toolId, value);
  return value;
}
function saveCurrency(toolId, value) {
  viewCurrency.set(toolId, value);
  try { localStorage.setItem(`${CURRENCY_KEY}:${toolId}`, value); } catch (err) { /* не критично */ }
}
// Подпись вкладки «дешёвые» зависит от валюты (порог в Steam задан в единицах валюты).
const tabLabel = (toolId, tab, currency) => (toolId === 'steam' && tab.id === 'under10' ? (currency === 'uah' ? '🎯 До 400 ₴' : '🎯 До $10') : tab.label);

function renderViewTool(content, tool) {
  const tabs = tool.tabs || [];
  if (!tabs.length) { content.innerHTML = `${toolHeader(tool)}<div class="empty">Нет доступных разделов.</div>`; return; }
  let current = tabs.some((t) => t.id === viewTab.get(tool.id)) ? viewTab.get(tool.id) : tabs[0].id;
  let sort = viewSort.get(tool.id) || 'default';
  const hasCurrency = CURRENCY_TOOLS.has(tool.id);
  let currency = hasCurrency ? loadCurrency(tool.id) : null;
  const tabDef = (id) => tabs.find((t) => t.id === id) || {};
  const hasSubscription = tool.id === 'epic';

  content.innerHTML = `
    ${toolHeader(tool)}
    <div class="chat-chips view-tabs" role="tablist">
      ${tabs.map((t) => `<button class="ch" role="tab" data-vtab="${t.id}" aria-pressed="${t.id === current}">${esc(tabLabel(tool.id, t, currency))}</button>`).join('')}
    </div>
    <div id="view-extra" class="stack"></div>
    <div id="view-sort"></div>
    <div id="view-body" class="stack"></div>`;
  const body = $('#view-body', content);
  const extra = $('#view-extra', content);
  const sortBox = $('#view-sort', content);

  // Состояние вкладки: все уже загруженные позиции и признак «есть ещё». Показать ещё = следующий запрос с offset.
  const paint = (entry, tab, error) => {
    if (tab !== current || !content.isConnected) return; // успели переключить вкладку или закрыть экран
    if (error) {
      body.innerHTML = `<div class="banner err">${ic('error')}<span>${esc(error)}</span></div>
        <button class="btn alt" id="view-retry">${ic('retry')} Повторить</button>`;
      $('#view-retry', body).onclick = () => load(tab, { refresh: true });
      return;
    }
    body.innerHTML = `
      <div class="list">${entry.items.map(dealHtml).join('')}</div>
      ${entry.hasMore ? `<button class="btn alt" id="view-more">Показать ещё (${entry.total - entry.items.length})</button>` : ''}
      <div class="view-foot"><span class="note">${entry.stale ? 'Магазин не отвечает - показаны сохранённые данные. ' : ''}Показано ${entry.items.length} из ${entry.total} · обновлено ${fmtAgo(entry.updatedAt)}</span>
        <button class="btn small ghost" id="view-refresh">${ic('retry')} Обновить</button></div>`;
    $$('[data-url]', body).forEach((b) => { b.onclick = () => openExternal(b.dataset.url); });
    $('#view-refresh', body).onclick = () => load(tab, { refresh: true });
    const more = $('#view-more', body);
    if (more) more.onclick = () => loadMore(tab, entry, more);
  };

  const paintSort = () => {
    const showSort = !tabDef(current).nosort;
    const currencyHtml = hasCurrency ? `
      <div class="chat-chips view-currency" role="group" aria-label="Валюта">
        ${CURRENCY_OPTIONS.map((o) => `<button class="ch" data-vcur="${o.id}" aria-pressed="${o.id === currency}">${esc(o.label)}</button>`).join('')}
      </div>` : '';
    sortBox.innerHTML = currencyHtml + (showSort ? `
      <div class="chat-chips view-sorts" aria-label="Сортировка">
        ${SORT_OPTIONS.map((o) => `<button class="ch" data-vsort="${o.id}" aria-pressed="${o.id === sort}">${esc(o.label)}</button>`).join('')}
      </div>` : '');
    $$('[data-vcur]', sortBox).forEach((b) => {
      b.onclick = () => {
        if (b.dataset.vcur === currency) return;
        currency = b.dataset.vcur;
        saveCurrency(tool.id, currency);
        $$('[data-vtab]', content).forEach((x) => { const def = tabDef(x.dataset.vtab); x.textContent = tabLabel(tool.id, def, currency); });
        paintSort();
        load(current);
      };
    });
    $$('[data-vsort]', sortBox).forEach((b) => {
      b.onclick = () => {
        sort = b.dataset.vsort;
        viewSort.set(tool.id, sort);
        paintSort();
        load(current);
      };
    });
  };

  const paintExtra = async () => {
    extra.innerHTML = '';
    if (!hasSubscription || current !== 'free') return;
    const tab = current;
    extra.innerHTML = '<div class="card"><div class="limit"><span>Загружаем подписку…</span></div></div>';
    let subscribed = false;
    try { subscribed = (await api.epicSubscription()).subscribed; } catch (err) { extra.innerHTML = ''; return; }
    if (tab !== current || !content.isConnected) return;
    extra.innerHTML = `
      <div class="card">
        <label class="check-row"><input type="checkbox" id="epic-sub" ${subscribed ? 'checked' : ''}><span>Уведомлять о новых бесплатных раздачах</span></label>
        <div class="limit">${ic('info')}<span>Бот напишет в чат, когда начнётся новая раздача Epic Games.</span></div>
      </div>`;
    const box = $('#epic-sub', extra);
    box.onchange = async () => {
      box.disabled = true;
      try {
        const res = await api.setEpicSubscription(box.checked);
        box.checked = res.subscribed;
        toast(res.subscribed ? 'Подписка включена' : 'Подписка отключена');
      } catch (err) {
        box.checked = !box.checked;
        toast(err.message || 'Не удалось изменить подписку');
      } finally { box.disabled = false; }
    };
  };

  const effectiveSort = () => (tabDef(current).nosort ? 'default' : sort);

  const load = async (tab, { refresh = false } = {}) => {
    const key = `${tool.id}:${tab}:${effectiveSort()}:${currency || ''}`;
    const cached = viewCache.get(key);
    if (cached && !refresh && Date.now() - cached.updatedAt < 5 * 60 * 1000) { paint(cached, tab); return; }
    body.innerHTML = '<div class="center-box" style="min-height:30vh"><div class="spinner"></div><p>Загружаем…</p></div>';
    try {
      const data = await api.view(tool.id, tab, { refresh, sort: effectiveSort(), offset: 0, currency: currency || undefined });
      const entry = { items: data.items, total: data.total ?? data.items.length, hasMore: Boolean(data.hasMore), updatedAt: data.updatedAt || Date.now(), stale: data.stale };
      viewCache.set(key, entry);
      paint(entry, tab);
    } catch (err) {
      paint(null, tab, err.message || 'Не удалось загрузить данные.');
    }
  };

  const loadMore = async (tab, entry, button) => {
    button.disabled = true;
    button.textContent = 'Загружаем…';
    try {
      const data = await api.view(tool.id, tab, { sort: effectiveSort(), offset: entry.items.length, currency: currency || undefined });
      entry.items = [...entry.items, ...data.items];
      entry.total = data.total ?? entry.items.length;
      entry.hasMore = Boolean(data.hasMore);
      paint(entry, tab);
    } catch (err) {
      button.disabled = false;
      button.textContent = 'Показать ещё';
      toast(err.message || 'Не удалось загрузить');
    }
  };

  $$('[data-vtab]', content).forEach((b) => {
    b.onclick = () => {
      current = b.dataset.vtab;
      viewTab.set(tool.id, current);
      $$('[data-vtab]', content).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      paintSort();
      paintExtra();
      load(current);
    };
  });
  paintSort();
  paintExtra();
  load(current);
}

function fmtAgo(ts) {
  const min = Math.floor((Date.now() - ts) / 60000);
  return min < 1 ? 'только что' : `${min} мин назад`;
}

/* --- серверные инструменты: файлы, текст, адрес, параметры --- */

function paramsHtml(tool) {
  if (!tool.params?.length) return '';
  const rows = tool.params.map((p) => {
    const id = `param-${p.key}`;
    if (p.type === 'range') {
      return `<div class="param-group">
        <label class="param-label" for="${id}"><span>${esc(p.label)}</span><output id="out-${p.key}">${p.def}</output></label>
        <input id="${id}" type="range" min="${p.min}" max="${p.max}" value="${p.def}" data-prange="${p.key}">
      </div>`;
    }
    if (p.type === 'toggle' && p.checkbox) {
      return `<div class="param-group"><label class="check-row"><input type="checkbox" data-pcheck="${p.key}" ${p.def ? 'checked' : ''}><span>${esc(p.label)}</span></label></div>`;
    }
    if (p.type === 'toggle') {
      return `<div class="param-group"><div class="opts"><button class="ch" data-ptoggle="${p.key}" aria-pressed="${p.def ? 'true' : 'false'}">${esc(p.label)}</button></div></div>`;
    }
    if (p.type === 'text') {
      return `<div class="param-group"><label class="param-label" for="${id}"><span>${esc(p.label)}</span></label>
        <input id="${id}" type="${p.secret ? 'password' : 'text'}" autocomplete="off" value="${esc(p.def || '')}" placeholder="${esc(p.placeholder || '')}" data-ptext="${p.key}" maxlength="${p.secret ? 128 : 300}"></div>`;
    }
    if (p.type === 'combo') {
      return `<div class="param-group"><div class="param-label"><span>${esc(p.label)}</span></div>
        <div class="combo">
          <div class="opts" role="group">${p.options.map((o) => `<button class="ch" data-pcombo-chip="${p.key}" data-v="${esc(o.v)}" aria-pressed="${o.v === p.def}">${esc(o.l)}</button>`).join('')}</div>
          <input id="${id}" type="text" inputmode="text" autocomplete="off" value="${esc(p.def || '')}" placeholder="${esc(p.placeholder || '')}" data-pcombo="${p.key}" maxlength="40">
        </div></div>`;
    }
    return `<div class="param-group"><div class="param-label"><span>${esc(p.label)}</span></div>
      <div class="opts" role="group" aria-label="${esc(p.label)}">${p.options.map((o) => `<button class="ch" data-popt="${p.key}" data-v="${esc(o.v)}" aria-pressed="${o.v === p.def}">${esc(o.l)}</button>`).join('')}</div></div>`;
  });
  return `<div class="card">${rows.join('')}</div>`;
}

function bindParams(content) {
  $$('input[data-prange]', content).forEach((input) => {
    input.oninput = () => { const out = $(`#out-${input.dataset.prange}`, content); if (out) out.textContent = input.value; };
  });
  $$('[data-popt]', content).forEach((b) => {
    b.onclick = () => $$(`[data-popt="${b.dataset.popt}"]`, content).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });
  $$('[data-ptoggle]', content).forEach((b) => {
    b.onclick = () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
  });
  $$('[data-pcombo-chip]', content).forEach((b) => {
    b.onclick = () => {
      const key = b.dataset.pcomboChip;
      $(`[data-pcombo="${key}"]`, content).value = b.dataset.v;
      $$(`[data-pcombo-chip="${key}"]`, content).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    };
  });
  $$('input[data-pcombo]', content).forEach((input) => {
    input.oninput = () => $$(`[data-pcombo-chip="${input.dataset.pcombo}"]`, content).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.v === input.value.trim())));
  });
}

function collectParams(content, tool) {
  const params = {};
  (tool.params || []).forEach((p) => {
    if (p.type === 'range') params[p.key] = $(`[data-prange="${p.key}"]`, content)?.value;
    else if (p.type === 'toggle' && p.checkbox) params[p.key] = Boolean($(`[data-pcheck="${p.key}"]`, content)?.checked);
    else if (p.type === 'toggle') params[p.key] = $(`[data-ptoggle="${p.key}"]`, content)?.getAttribute('aria-pressed') === 'true';
    else if (p.type === 'text') params[p.key] = $(`[data-ptext="${p.key}"]`, content)?.value ?? '';
    else if (p.type === 'combo') params[p.key] = $(`[data-pcombo="${p.key}"]`, content)?.value.trim() ?? '';
    else params[p.key] = $(`[data-popt="${p.key}"][aria-pressed="true"]`, content)?.dataset.v ?? p.def;
  });
  return params;
}

function inputHtml(tool) {
  if (tool.input === 'text') {
    return `<div class="file-area">
      <label class="param-label" for="tool-text">Текст</label>
      <div class="input-wrap">
        <textarea id="tool-text" placeholder="${esc(tool.placeholder || 'Введите текст…')}" rows="4" maxlength="4000"></textarea>
        <button class="paste-btn" type="button" data-paste="tool-text">${ic('paste')} Вставить</button>
      </div></div>`;
  }
  if (tool.input === 'url') {
    return `<div class="file-area">
      <label class="param-label" for="tool-url">Ссылка или адрес</label>
      <div class="input-wrap">
        <input id="tool-url" type="text" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="${esc(tool.placeholder || 'https://…')}" maxlength="2000">
        <button class="paste-btn" type="button" data-paste="tool-url">${ic('paste')} Вставить</button>
      </div></div>`;
  }
  return '';
}

/** Блок выбора файлов: один файл, список (merge) или слоты (видео + водяной знак). */
function filesHtml(tool) {
  const limit = Math.round(maxBytes(tool) / MB);
  const item = (entry, i, extra = '') => `
    <div class="file-item">
      <span class="ic">${ic(kindIcon(entry.name))}</span>
      <span class="gr"><b>${esc(entry.name)}</b><small>${fmtSize(entry.size)}${entry.chat ? ' · из чата' : ''}</small></span>
      ${extra}
      <button class="rm" data-remove-file="${i}" aria-label="Убрать файл">${ic('close')}</button>
    </div>`;
  const drop = (label, slot) => `
    <div class="file-drop" data-drop="${slot}" tabindex="0" role="button">
      ${ic('upload')}<span>${label}</span><small>до ${limit} МБ</small>
    </div>`;

  const chatChips = chatCandidates(tool);
  const chips = chatChips.length ? `
    <div class="slot-label">Из чата с ботом</div>
    <div class="chat-chips">${chatChips.map((f) => `<button class="ch" data-chat-add="${f.id}">${esc(f.name)}</button>`).join('')}</div>` : '';

  if (tool.slots) {
    return `<div class="file-area">${tool.slots.map((slot, i) => `
      <div class="slot-label">${i + 1}. ${esc(slot.label)}</div>
      ${state.toolFiles[i] ? item(state.toolFiles[i], i) : drop('Выберите файл', i)}`).join('')}${chips}</div>`;
  }
  {
    const list = state.toolFiles;
    const ordered = Boolean(tool.multi);
    return `<div class="file-area">
      ${list.map((entry, i) => item(entry, i, !ordered ? '' : `<span class="mv">
        <button data-move="${i}:-1" ${i === 0 ? 'disabled' : ''} aria-label="Выше">${ic('up')}</button>
        <button data-move="${i}:1" ${i === list.length - 1 ? 'disabled' : ''} aria-label="Ниже">${ic('down')}</button></span>`)).join('')}
      ${drop(list.length ? 'Добавить ещё файлы' : 'Выберите файлы', 'multi')}
      ${list.length > 1 ? `<p class="note">${ordered ? 'Порядок файлов в результате такой же, как в списке.' : 'Каждый файл обработается отдельно, результаты будут в одном списке.'}</p>` : ''}${chips}</div>`;
  }
}

function chatCandidates(tool) {
  const allowed = new Set((tool.slots ? tool.slots.flatMap((s) => s.formats) : tool.formats) || []);
  const taken = new Set(state.toolFiles.filter((e) => e?.chat).map((e) => e.chat.id));
  return state.chatFiles.filter((f) => allowed.has(extOf(f.name)) && !taken.has(f.id));
}

function prepareFileInput({ multiple, accept }) {
  const input = $('#file-input');
  input.multiple = multiple;
  input.accept = accept;
}

function acceptAttr(formats) {
  return (formats || []).map((f) => `.${f}`).join(',');
}

function addFiles(tool, fileList, slotIndex) {
  const incoming = [...fileList];
  const accepted = [];
  for (const file of incoming) {
    const allowed = (tool.slots ? tool.slots[slotIndex]?.formats : tool.formats) || [];
    const slotMax = tool.slots?.[slotIndex]?.maxMb;
    if (slotMax && file.size > slotMax * MB) { toast(`Файл «${file.name}» больше ${slotMax} МБ - для этого слота это максимум`); continue; }
    if (file.size > maxBytes(tool)) { toast(`Файл «${file.name}» больше ${Math.round(maxBytes(tool) / MB)} МБ`); continue; }
    if (allowed.length && !allowed.includes(extOf(file.name))) { toast(`Формат «${extOf(file.name) || 'без расширения'}» не подходит для этого инструмента`); continue; }
    accepted.push({ file, name: file.name, size: file.size });
  }
  if (!accepted.length) return;

  if (tool.slots) state.toolFiles[slotIndex] = accepted[0];
  else {
    if (state.toolFiles.length + accepted.length > filesLimit()) toast(`За раз можно не больше ${filesLimit()} файлов`);
    state.toolFiles = [...state.toolFiles, ...accepted].slice(0, filesLimit());
  }
  redrawTool(tool);
}

function addChatFile(tool, chat) {
  const entry = { chat, name: chat.name, size: chat.size };
  if (tool.slots) {
    const idx = tool.slots.findIndex((slot, i) => !state.toolFiles[i] && slot.formats.includes(extOf(chat.name)));
    if (idx < 0) return toast('Все подходящие слоты уже заполнены');
    if (tool.slots[idx].maxMb && chat.size > tool.slots[idx].maxMb * MB) return toast(`Файл больше ${tool.slots[idx].maxMb} МБ - для этого слота это максимум`);
    state.toolFiles[idx] = entry;
  } else if (state.toolFiles.length >= filesLimit()) return toast(`За раз можно не больше ${filesLimit()} файлов`);
  else state.toolFiles = [...state.toolFiles, entry];
  redrawTool(tool);
}

let redraw = null;
const redrawTool = (tool) => { if (redraw) redraw(tool); };

function renderServerTool(content, tool, prefill = null) {
  const needsFile = tool.input === 'file';
  const limit = Math.round(maxBytes(tool) / MB);

  content.innerHTML = `
    ${toolHeader(tool)}
    ${needsFile ? filesHtml(tool) : ''}
    ${inputHtml(tool)}
    ${paramsHtml(tool)}
    <div class="card">
      <div class="limit">${ic('info')}<span>${needsFile ? `Размер файла до ${limit} МБ. ` : ''}Результат хранится ${storageMin()} мин.${tool.slots ? '' : ` Файлов за раз - до ${filesLimit()}.`}</span></div>
    </div>`;

  redraw = (t) => {
    // Перерисовываем только блок файлов, чтобы не потерять введённые параметры и текст.
    const area = content.querySelector('.file-area');
    if (!area) return;
    const wrapper = document.createElement('div');
    wrapper.innerHTML = filesHtml(t);
    area.replaceWith(wrapper.firstElementChild);
    bindFiles(content, tool);
  };

  bindFiles(content, tool);
  bindParams(content);
  applyPrefill(content, tool, prefill);
  $$('[data-paste]', content).forEach((b) => {
    b.onclick = async () => {
      const el = $(`#${b.dataset.paste}`, content);
      const text = await readClipboardText();
      if (text) { el.value = text; el.focus(); toast('Вставлено'); }
    };
  });

  const start = () => {
    const text = $('#tool-text', content)?.value.trim() || '';
    const url = $('#tool-url', content)?.value.trim() || '';
    const entries = state.toolFiles.filter(Boolean);

    if (needsFile) {
      const required = tool.slots ? tool.slots.length : 1;
      if (entries.length < required) return toast(tool.slots ? 'Выберите все файлы' : 'Выберите файл');
      if (tool.multi && entries.length < 2 && tool.id !== 'i2pdf') return toast('Нужно минимум 2 файла');
    }
    if (tool.input === 'text' && !text) return toast('Введите текст');
    if (tool.input === 'url' && !url) return toast('Введите адрес');

    // Порядок файлов: токены c:<id> (из чата) и u:<n> (загруженные) - сервер соберёт их в этом порядке.
    let uploadIndex = 0;
    const order = entries.map((e) => (e.chat ? `c:${e.chat.id}` : `u:${uploadIndex++}`));
    submitTask(tool, {
      files: entries.filter((e) => e.file).map((e) => e.file),
      chatFileIds: entries.filter((e) => e.chat).map((e) => e.chat.id),
      chatNames: entries.filter((e) => e.chat).map((e) => e.chat.name),
      order,
      params: collectParams(content, tool),
      text: tool.input === 'text' ? text : '',
      url: tool.input === 'url' ? url : '',
    });
  };
  setMain('Начать обработку', start);
}

function bindFiles(content, tool) {
  $$('[data-drop]', content).forEach((drop) => {
    const slot = drop.dataset.drop === 'multi' ? 0 : Number(drop.dataset.drop);
    const formats = tool.slots ? tool.slots[slot].formats : tool.formats;
    const open = () => {
      fileTarget = { kind: 'tool', tool, slot };
      prepareFileInput({ multiple: !tool.slots, accept: acceptAttr(formats) });
      $('#file-input').click();
    };
    drop.onclick = open;
    drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('drag'); if (e.dataTransfer.files.length) addFiles(tool, e.dataTransfer.files, slot); });
  });
  $$('[data-remove-file]', content).forEach((b) => {
    b.onclick = () => {
      const i = Number(b.dataset.removeFile);
      if (tool.slots) state.toolFiles[i] = null;
      else state.toolFiles.splice(i, 1);
      redrawTool(tool);
    };
  });
  $$('[data-move]', content).forEach((b) => {
    b.onclick = () => {
      const [i, d] = b.dataset.move.split(':').map(Number);
      const list = state.toolFiles;
      [list[i], list[i + d]] = [list[i + d], list[i]];
      redrawTool(tool);
    };
  });
  $$('[data-chat-add]', content).forEach((b) => {
    b.onclick = () => addChatFile(tool, state.chatFiles.find((f) => String(f.id) === b.dataset.chatAdd));
  });
}

/** Обработчик системного диалога выбора файла (один на всё приложение). */
export function initFileInput() {
  $('#file-input').addEventListener('change', (e) => {
    const files = e.target.files;
    if (files.length && fileTarget) {
      if (fileTarget.kind === 'home') handleHomeFiles(files);
      else addFiles(fileTarget.tool, files, fileTarget.slot);
    }
    e.target.value = '';
  });
}

/* --- клиентские инструменты (считаются в браузере) --- */

function fieldHtml(field, i) {
  return `<div class="field">
    <div class="lab"><span>${esc(field.label)}</span><button class="copy-btn" data-copy-field="${i}">${ic('copy')} Копировать</button></div>
    <div class="val">${esc(field.value)}</div>
  </div>`;
}

function renderClientTool(content, tool, prefill = null) {
  const spec = CLIENT_TOOLS[tool.id];
  const needsText = tool.input === 'text';
  let last = { fields: [] };

  content.innerHTML = `
    ${toolHeader(tool)}
    <div class="banner info">${ic('shield')}<span>Считается прямо в приложении - данные никуда не отправляются.</span></div>
    ${needsText ? `<div class="file-area">
      <label class="param-label" for="tool-text">${tool.id === 'jwt' ? 'JWT-токен' : 'Текст'}</label>
      <div class="input-wrap">
        <textarea id="tool-text" placeholder="${esc(tool.placeholder || 'Введите текст…')}" rows="${tool.multiline ? 5 : 4}"></textarea>
        <button class="paste-btn" type="button" data-paste="tool-text">${ic('paste')} Вставить</button>
      </div></div>` : ''}
    ${paramsHtml(tool)}
    ${spec.generator ? `<button class="btn alt" id="regen">${ic('retry')} ${tool.id === 'uuid' ? 'Сгенерировать ещё' : 'Сгенерировать другой'}</button>` : ''}
    <div id="client-result" class="stack"></div>`;

  bindParams(content);
  applyPrefill(content, tool, prefill);
  const out = $('#client-result', content);

  const run = async () => {
    if (!content.isConnected) return; // отложенный пересчёт мог сработать уже после закрытия экрана
    const field = $('#tool-text', content);
    const text = needsText && field ? field.value : '';
    const params = collectParams(content, tool);
    if (needsText && !text.trim() && !spec.allowEmpty) { out.innerHTML = ''; last = { fields: [] }; return; }
    try {
      last = await spec.compute({ text, params, count: tool.id === 'uuid' ? 1 : undefined });
    } catch (err) {
      last = { error: 'Не удалось выполнить операцию.' };
    }
    out.innerHTML = last.error
      ? `<div class="banner err">${ic('error')}<span>${esc(last.error)}</span></div>`
      : `${last.fields.map(fieldHtml).join('')}${last.note ? `<p class="note">${esc(last.note)}</p>` : ''}`;
    $$('[data-copy-field]', out).forEach((b) => {
      b.onclick = async () => { toast((await copyText(last.fields[Number(b.dataset.copyField)].value)) ? 'Скопировано' : 'Не удалось скопировать'); haptic('light'); };
    });
  };

  const debounced = debounce(run, 150);
  $('#tool-text', content)?.addEventListener('input', debounced);
  content.addEventListener('click', (e) => { if (e.target.closest('.ch, [data-pcombo-chip]')) debounced(); });
  content.addEventListener('input', (e) => { if (e.target.matches('input[data-prange], input[data-ptext], input[data-pcombo]')) debounced(); });
  $$('[data-paste]', content).forEach((b) => {
    b.onclick = async () => {
      const text = await readClipboardText();
      if (text) { $('#tool-text', content).value = text; run(); toast('Вставлено'); }
    };
  });
  $('#regen', content)?.addEventListener('click', () => { run(); haptic('light'); });

  run();
  setMain('Скопировать результат', async () => {
    if (!last.primary) return toast('Пока нечего копировать');
    toast((await copyText(last.primary)) ? 'Скопировано' : 'Не удалось скопировать');
  });
}

