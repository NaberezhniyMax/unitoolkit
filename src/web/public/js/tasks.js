import { api } from './api.js';
import { state, byId } from './state.js';
import { esc, ic, fmtSize, fmtDate, fmtDuration, markdownLite, copyText } from './util.js';
import { toast, pushScreen, popScreen, refreshMain, refreshTop, confirmSheet } from './ui.js';
import { downloadFile, openInBrowser, haptic } from './tg.js';

/* Задачи: создание (загрузка с прогрессом), опрос статуса, карточки, экран деталей, скачивание. */

const ACTIVE = ['uploading', 'queued', 'processing'];
export const isActive = (t) => ACTIVE.includes(t.status);

const localTasks = []; // задачи на этапе загрузки (ещё нет на сервере)
let localSeq = 1;
let activeDetailId = null;
const redirects = new Map(); // local_N -> серверный id (если загрузка завершилась раньше, чем открылся экран задачи)
let pollTimer = null;

export const allTasks = () => [...localTasks, ...state.tasks].sort((a, b) => b.createdAt - a.createdAt);
export const findTask = (id) => allTasks().find((t) => t.id === id);

export function statusLabel(status) {
  return { uploading: 'Загружается', queued: 'В очереди', processing: 'Обрабатывается', completed: 'Выполнено', error: 'Ошибка', cancelled: 'Отменена' }[status] || status;
}

export function statusTag(status) {
  const cls = status === 'completed' ? 'ok' : status === 'error' ? 'err' : status === 'cancelled' ? 'warn' : 'acc';
  return `<span class="tag ${cls}">${statusLabel(status)}</span>`;
}

const taskIcon = (t) => (byId(t.toolId) ? byId(t.toolId).cat : 'file');
const iconFor = (t) => ic(taskIcon(t));

/* Сколько ещё хранится результат. Сервер присылает остаток в мс на момент ответа (expiresInMs) -
   считаем от времени получения, поэтому неточные часы устройства не мешают. */
export function stamp(t) { t._recvAt = Date.now(); return t; }
const leftMs = (t) => (t.expiresInMs == null ? 0 : t.expiresInMs - (Date.now() - (t._recvAt || Date.now())));
const leftText = (t) => {
  const left = leftMs(t);
  return left > 60 * 1000 ? `ещё ${fmtDuration(left)}` : 'меньше минуты';
};

function signature(t) {
  return `${t.status}|${t.error || ''}|${t.result ? 'r' : ''}|${t.filesExpired ? 'x' : ''}`;
}

/* ------------------------------------------------------------------ карточки */

function progressBlock(t) {
  if (t.status === 'uploading') {
    const speed = t.speed ? `${(t.speed / 1048576).toFixed(1)} МБ/с` : '';
    return `
      <div class="progress"><div data-prog="${t.id}" style="width:${Math.round(t.progress || 0)}%"></div></div>
      <div class="task-meta"><span data-prog-text="${t.id}">${Math.round(t.progress || 0)}%</span><span data-prog-speed="${t.id}">${speed}</span></div>`;
  }
  return `
    <div class="progress indeterminate"><div></div></div>
    <div class="task-meta"><span>${t.status === 'queued' ? 'Ждёт своей очереди…' : 'Обрабатывается на сервере…'}</span></div>`;
}

function resultSummary(t) {
  const files = t.result?.files || [];
  const texts = t.result?.texts || [];
  if (files.length) {
    const first = files[0];
    return `
      <div class="task-result">
        <span class="ic">${ic('check')}</span>
        <span class="gr"><b>${esc(files.length > 1 ? `${files.length} файла(ов)` : first.name)}</b><small>${files.length > 1 ? esc(first.name) : fmtSize(first.size)}${t.filesExpired ? ' · файлы удалены' : ` · хранится <span data-expire="${t.id}">${leftText(t)}</span>`}</small></span>
        ${t.filesExpired ? '' : `<button class="btn small" data-download="${t.id}">${ic('download')} Скачать</button>`}
      </div>`;
  }
  if (texts.length) {
    return `<div class="task-result"><span class="ic">${ic('check')}</span><span class="gr"><b>Результат готов</b><small>Откройте, чтобы посмотреть</small></span></div>`;
  }
  return '';
}

export function taskCard(t) {
  const active = isActive(t);
  return `
    <div class="task-card" data-task-id="${t.id}" data-status="${t.status}">
      <div class="head">
        <span class="ic">${iconFor(t)}</span>
        <span class="gr"><b>${esc(t.toolName)}</b><small>${esc(t.fileName)}${t.fileSize ? ` · ${fmtSize(t.fileSize)}` : ''}</small></span>
        ${statusTag(t.status)}
      </div>
      ${active ? progressBlock(t) : ''}
      ${t.status === 'completed' ? resultSummary(t) : ''}
      ${t.status === 'error' ? `<div class="task-meta" style="color:var(--danger)">${esc(t.error || 'Ошибка')}</div>` : ''}
      <div class="task-actions">
        ${active ? `<button class="btn small ghost" data-cancel="${t.id}">${ic('cancel')} Отменить</button>` : ''}
        ${t.canRetry ? `<button class="btn small ghost" data-retry="${t.id}">${ic('retry')} Повторить</button>` : ''}
        <button class="btn small ghost" data-detail="${t.id}">${ic('info')} Подробнее</button>
      </div>
    </div>`;
}

export function bindTaskActions(root) {
  root.querySelectorAll('[data-task-id]').forEach((card) => {
    const id = card.dataset.taskId;
    card.querySelector('[data-detail]')?.addEventListener('click', (e) => { e.stopPropagation(); openTaskDetail(id); });
    card.querySelector('[data-cancel]')?.addEventListener('click', (e) => { e.stopPropagation(); cancelTask(id); });
    card.querySelector('[data-retry]')?.addEventListener('click', (e) => { e.stopPropagation(); retryTask(id); });
    card.querySelector('[data-download]')?.addEventListener('click', (e) => { e.stopPropagation(); quickDownload(id); });
  });
}

export function renderAllTasks(content) {
  const list = allTasks();
  content.innerHTML = list.length ? `<div class="list">${list.map(taskCard).join('')}</div>` : '<div class="empty">Пока нет задач.</div>';
  bindTaskActions(content);
}

export function openAllTasks() {
  pushScreen('Все задачи', renderAllTasks, 'all-tasks');
}

/* ------------------------------------------------------------------ экран деталей */

function paramsRows(t) {
  const tool = byId(t.toolId);
  const rows = [];
  (tool?.params || []).forEach((def) => {
    if (!(def.key in (t.params || {}))) return;
    let value = t.params[def.key];
    if (def.type === 'options') value = def.options.find((o) => o.v === String(value))?.l ?? value;
    else if (def.type === 'toggle') value = value ? 'Да' : 'Нет';
    if (def.secret) value = value ? '••••' : '-';
    rows.push(`<p>${esc(def.label)}: <b>${esc(value)}</b></p>`);
  });
  return rows.join('');
}

export function resultBlock(t) {
  const result = t.result;
  if (!result) return '';
  const parts = [];

  (result.files || []).forEach((file, i) => {
    if (t.filesExpired || !file.url) return;
    if (file.kind === 'image' && file.previewUrl) parts.push(`<img class="preview" src="${esc(file.previewUrl)}" alt="${esc(file.name)}" loading="lazy">`);
    if (file.kind === 'audio' && file.previewUrl) parts.push(`<audio class="preview" controls preload="none" src="${esc(file.previewUrl)}"></audio>`);
    if (file.kind === 'video' && file.previewUrl) parts.push(`<video class="preview" controls preload="metadata" playsinline src="${esc(file.previewUrl)}"></video>`);
    parts.push(`
      <div class="task-result">
        <span class="ic">${ic('file')}</span>
        <span class="gr"><b>${esc(file.name)}</b><small>${fmtSize(file.size)}</small></span>
        <button class="btn small" data-dl-file="${i}">${ic('download')} Скачать</button>
      </div>`);
  });

  if (!t.filesExpired && result.zipUrl) parts.push(`<button class="btn alt" data-dl-zip>${ic('zip')} Скачать всё (ZIP)</button>`);

  (result.texts || []).forEach((item, i) => {
    if (item.plain) parts.push(`<p class="note" style="white-space:pre-wrap">${esc(item.text)}</p>`);
    else {
      parts.push(`<div class="result-text">${item.markdown ? markdownLite(item.text) : esc(item.text)}</div>
        <button class="btn small alt" data-copy-text="${i}">${ic('copy')} Скопировать текст</button>`);
    }
  });

  if (t.filesExpired) parts.push('<div class="banner">Файлы уже удалены с сервера. Запустите инструмент заново.</div>');
  return parts.join('');
}

/** Подсказка-иконка «Выполнено. Файлы хранятся ещё …»: текст показывается при наведении (на телефоне - по касанию). */
export function expiryTipHtml(t) {
  const left = leftMs(t);
  if (t.filesExpired || left <= 0) return `<span class="info-tip" tabindex="0" role="note" data-tip="Выполнено. Файлы уже удалены с сервера.">${ic('info')}</span>`;
  return `<span class="info-tip" tabindex="0" role="note" data-tip="Выполнено. Файлы хранятся ещё ${esc(fmtDuration(left))}, затем удаляются с сервера.">${ic('info')}</span>`;
}

/** Обработчики блока результата (скачать файл, ZIP, скопировать текст) - общие для экрана задачи и «мгновенных» инструментов. */
export function bindResultBlock(content, t) {
  content.querySelectorAll('[data-dl-file]').forEach((b) => {
    b.onclick = () => { const f = t.result.files[Number(b.dataset.dlFile)]; downloadFile(f.url, f.name); };
  });
  content.querySelector('[data-dl-zip]')?.addEventListener('click', () => downloadFile(t.result.zipUrl, 'result.zip'));
  content.querySelectorAll('[data-copy-text]').forEach((b) => {
    b.onclick = async () => {
      const item = t.result.texts.filter((x) => !x.plain)[Number(b.dataset.copyText)] || t.result.texts[Number(b.dataset.copyText)];
      toast((await copyText(item.text.replace(/[*_`]/g, ''))) ? 'Скопировано' : 'Не удалось скопировать');
    };
  });
}

export function renderTaskDetail(content, t) {
  const active = isActive(t);
  const hasFiles = Boolean(t.result?.files?.length) && !t.filesExpired;
  const expiryLeft = leftMs(t);

  content.innerHTML = `
    <div class="card">
      <div style="display:flex;align-items:center;gap:12px">
        <span class="ic" style="width:44px;height:44px;border-radius:12px;background:var(--surface2);display:grid;place-items:center;color:var(--accent);flex:none">${iconFor(t)}</span>
        <div style="flex:1;min-width:0">
          <h3 style="margin:0">${esc(t.toolName)}</h3>
          <small style="color:var(--hint);display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.fileName)}</small>
        </div>
        ${statusTag(t.status)}
      </div>
      ${active ? progressBlock(t) : ''}
      ${t.status === 'error' ? `<div class="banner err">${ic('error')}<span>${esc(t.error || 'Ошибка')}</span></div>` : ''}
      ${t.status === 'completed' ? resultBlock(t) : ''}
      ${hasFiles && expiryLeft > 0 ? `<p class="note">Выполнено. Файлы хранятся <span data-expire="${t.id}">${leftText(t)}</span>, затем удаляются с сервера.</p>` : ''}
      ${t.status === 'completed' && t.filesExpired ? '<p class="note">Выполнено. Файлы уже удалены с сервера - запустите задачу заново.</p>' : ''}
    </div>

    ${hasFiles ? `<button class="btn alt" id="detail-send">${ic('send')} Отправить в чат с ботом</button>
    <label class="check-row"><input type="checkbox" id="detail-asfile" ${localStorage.getItem('sendAsFile') === '1' ? 'checked' : ''}><span>Отправить как файл</span></label>
    <button class="link-btn" id="detail-browser" style="align-self:flex-start">Не скачивается? Открыть в браузере</button>` : ''}

    <div class="card">
      <h3>Параметры</h3>
      <p>Вход: <b>${esc(t.fileName)}</b>${t.fileSize ? ` · ${fmtSize(t.fileSize)}` : ''}</p>
      ${paramsRows(t)}
      ${t.url ? `<p>Адрес: <b>${esc(t.url)}</b></p>` : ''}
      <p>Создана: ${fmtDate(t.createdAt)}</p>
    </div>

    <div class="row">
      ${active ? `<button class="btn danger" id="detail-cancel">${ic('cancel')} Отменить</button>` : ''}
      ${t.canRetry ? `<button class="btn" id="detail-retry">${ic('retry')} Повторить</button>` : ''}
      ${!active && !String(t.id).startsWith('local_') ? `<button class="btn ghost" id="detail-delete">${ic('trash')} Удалить</button>` : ''}
    </div>`;

  content.querySelector('#detail-cancel')?.addEventListener('click', () => cancelTask(t.id));
  content.querySelector('#detail-retry')?.addEventListener('click', () => { popScreen(); retryTask(t.id); });
  content.querySelector('#detail-delete')?.addEventListener('click', () => removeTask(t.id));
  content.querySelector('#detail-send')?.addEventListener('click', async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    try { await api.sendTask(t.id, Boolean(content.querySelector('#detail-asfile')?.checked)); toast('Отправлено в чат с ботом'); haptic('success'); } catch (err) { toast(err.message); haptic('error'); }
    button.disabled = false;
  });
  content.querySelector('#detail-asfile')?.addEventListener('change', (e) => { try { localStorage.setItem('sendAsFile', e.currentTarget.checked ? '1' : '0'); } catch (err) { /* без запоминания */ } });
  content.querySelector('#detail-browser')?.addEventListener('click', () => {
    const f = t.result.files[0];
    openInBrowser(t.result.files.length > 1 && t.result.zipUrl ? t.result.zipUrl : f.url);
  });
  bindResultBlock(content, t);
}

export function openTaskDetail(requestedId) {
  const id = redirects.get(requestedId) || requestedId;
  const t = findTask(id);
  if (!t) return;
  activeDetailId = id;
  pushScreen('Задача', (content) => {
    const current = findTask(activeDetailId);
    if (current) renderTaskDetail(content, current);
    else content.innerHTML = '<div class="empty">Задача удалена.</div>';
  }, 'task-detail');
}

/* ------------------------------------------------------------------ действия */

function quickDownload(id) {
  const t = findTask(id);
  const files = t?.result?.files || [];
  if (!files.length || t.filesExpired) return toast('Файл недоступен');
  if (files.length > 1 && t.result.zipUrl) downloadFile(t.result.zipUrl, 'result.zip');
  else downloadFile(files[0].url, files[0].name);
}

export async function cancelTask(id) {
  const t = findTask(id);
  if (!t) return;
  if (String(id).startsWith('local_')) {
    t._abort?.abort();
    t.status = 'cancelled';
    t.canRetry = true;
    changed();
    return;
  }
  try {
    const updated = await api.cancelTask(id);
    replaceTask(updated);
    toast('Задача отменена');
  } catch (err) { toast(err.message); }
}

export async function retryTask(id) {
  const t = findTask(id);
  if (!t) return;
  if (String(id).startsWith('local_')) {
    const form = t._form;
    removeLocal(id);
    if (form) submitTask(byId(t.toolId), form, { silent: true });
    return;
  }
  try {
    const task = stamp(await api.retryTask(id));
    state.tasks.unshift(task);
    startPolling();
    changed();
    toast('Запущено повторно');
  } catch (err) { toast(err.message); }
}

async function removeTask(id) {
  if (!(await confirmSheet({ title: 'Удалить задачу?', text: 'Файлы результата тоже будут удалены.', confirmLabel: 'Удалить', danger: true }))) return;
  try {
    await api.deleteTask(id);
    state.tasks = state.tasks.filter((t) => t.id !== id);
    popScreen();
    changed();
  } catch (err) { toast(err.message); }
}

/* ------------------------------------------------------------------ обновление интерфейса */

function removeLocal(id) {
  const i = localTasks.findIndex((t) => t.id === id);
  if (i >= 0) localTasks.splice(i, 1);
}

function replaceTask(task) {
  stamp(task);
  const i = state.tasks.findIndex((t) => t.id === task.id);
  if (i >= 0) state.tasks[i] = task;
  else state.tasks.unshift(task);
  changed();
}

/** Перерисовывает то, что сейчас на экране и зависит от задач. */
function changed() {
  const top = state.stack[state.stack.length - 1];
  if (top && (top.kind === 'task-detail' || top.kind === 'all-tasks')) refreshTop();
  // Главная лежит под экраном задачи и при возврате назад сама не перерисовывается: обновляем её сразу,
  // иначе после «Назад» на ней оставался старый прогресс уже выполненной задачи.
  if (state.tab === 'home') refreshMain();
}

/** Раз в 15 с: обновляет надписи «хранится ещё…», а когда срок вышел - перечитывает задачи с сервера (файлы удалены). */
function tickExpiry() {
  let expired = false;
  document.querySelectorAll('[data-expire]').forEach((el) => {
    const t = findTask(el.dataset.expire);
    if (!t) return;
    if (leftMs(t) <= 0) expired = true;
    else el.textContent = leftText(t);
  });
  if (expired) loadTasks().then(changed);
}
setInterval(tickExpiry, 15 * 1000);

function updateProgressDom(t) {
  const pct = Math.round(t.progress || 0);
  document.querySelectorAll(`[data-prog="${t.id}"]`).forEach((el) => { el.style.width = `${pct}%`; });
  document.querySelectorAll(`[data-prog-text="${t.id}"]`).forEach((el) => { el.textContent = `${pct}%`; });
  document.querySelectorAll(`[data-prog-speed="${t.id}"]`).forEach((el) => { el.textContent = t.speed ? `${(t.speed / 1048576).toFixed(1)} МБ/с` : ''; });
}

/* ------------------------------------------------------------------ опрос сервера */

export async function loadTasks() {
  try {
    state.tasks = (await api.tasks()).map(stamp);
    if (state.tasks.some(isActive)) startPolling();
  } catch (err) { /* список подтянется при следующем открытии */ }
}

export function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(async () => {
    const active = state.tasks.filter(isActive);
    if (!active.length) { clearInterval(pollTimer); pollTimer = null; return; }

    // Один запрос на весь список (а не по запросу на задачу): три задачи по 1,5 с упирались в лимит запросов,
    // сервер отвечал 429, а интерфейс молча оставался на «Обрабатывается».
    let fresh;
    try { fresh = (await api.tasks()).map(stamp); } catch (err) { return; }

    const before = new Map(state.tasks.map((t) => [t.id, t]));
    let dirty = fresh.length !== state.tasks.length;
    fresh.forEach((t) => {
      const old = before.get(t.id);
      if (!old || signature(t) === signature(old)) return;
      dirty = true;
      if (isActive(old) && t.status === 'completed') { toast(`Готово: ${t.toolName}`); haptic('success'); }
      if (isActive(old) && t.status === 'error') haptic('error');
    });
    state.tasks = fresh;
    if (dirty) changed();
  }, 1500);
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) loadTasks().then(changed); });

/* ------------------------------------------------------------------ создание */

/** Готовая задача, созданная сервером сразу (Фейк-переписка): добавляем в список и открываем карточку результата. */
export function showFinishedTask(task) {
  state.tasks.unshift(stamp(task));
  startPolling();
  changed();
  openTaskDetail(task.id);
}


/**
 * @param {object} tool - инструмент каталога
 * @param {{ files: File[], chatFileIds: number[], order: string[], params: object, text: string, url: string }} form
 */
export function submitTask(tool, form, { silent = false } = {}) {
  const abort = new AbortController();
  const names = form.files.map((f) => f.name);
  const local = {
    id: `local_${localSeq++}`, toolId: tool.id, toolName: tool.name, status: 'uploading', progress: 0, speed: 0,
    fileName: names[0] || form.chatNames?.[0] || (form.text || form.url || 'Запрос').slice(0, 80),
    fileSize: form.files.reduce((s, f) => s + f.size, 0), params: form.params, text: form.text, url: form.url,
    error: null, createdAt: Date.now(), result: null, canRetry: false, _abort: abort, _form: form,
  };
  localTasks.unshift(local);

  if (!silent) {
    popScreen();
    setTimeout(() => openTaskDetail(local.id), 280);
  } else changed();

  api.createTask({
    toolId: tool.id, params: form.params, text: form.text, url: form.url, files: form.files,
    chatFileIds: form.chatFileIds, order: form.order, signal: abort.signal,
    onProgress: ({ percent, speed }) => { local.progress = percent; local.speed = speed; updateProgressDom(local); },
  }).then((task) => {
    removeLocal(local.id);
    redirects.set(local.id, task.id);
    state.tasks.unshift(stamp(task));
    if (activeDetailId === local.id) activeDetailId = task.id;
    startPolling();
    changed();
  }).catch((err) => {
    if (err.code === 'aborted') return;
    local.status = 'error';
    local.error = err.message || 'Не удалось запустить задачу';
    local.canRetry = true;
    haptic('error');
    changed();
  });
}

