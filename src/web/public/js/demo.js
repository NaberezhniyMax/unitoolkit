import { ApiError } from './api.js';
import { state } from './state.js';

/* Демо-режим: тот же интерфейс, что у реального API, но всё в памяти страницы.
   Включается автоматически вне Telegram без сервера или параметром ?demo=1 -
   чтобы можно было посмотреть и отладить интерфейс без бэкенда. */

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now();
const MIN = 60000;

const me = {
  id: 786419802, name: 'Демо-пользователь', username: '@demo', lang: 'ru', role: 'admin', isAdmin: true, balance: 5500,
  accrual: { amount: 500, msUntilNext: 3 * 60 * MIN + 12 * MIN }, stats: { actions: 214, operations: 63 },
};

const tasks = [];
let taskSeq = 1;

const users = [
  { id: 786419802, username: '@demo', name: 'Демо-пользователь', role: 'admin', roleOverride: null, isAdmin: true, balance: 5500, regDate: new Date(now() - 90 * 864e5).toISOString(), lastActivity: new Date().toISOString(), actions: 214, operations: 63, blockedBot: false },
  { id: 123456789, username: '@testuser', name: 'Test User', role: 'default', roleOverride: null, isAdmin: false, balance: 1500, regDate: new Date(now() - 40 * 864e5).toISOString(), lastActivity: new Date(now() - 5 * 36e5).toISOString(), actions: 45, operations: 12, blockedBot: false },
  { id: 111222333, username: '@premium1', name: 'Premium User', role: 'premium', roleOverride: null, isAdmin: false, balance: 10000, regDate: new Date(now() - 120 * 864e5).toISOString(), lastActivity: new Date(now() - 30 * 36e5).toISOString(), actions: 300, operations: 150, blockedBot: false },
  { id: 555000111, username: null, name: 'Анна', role: 'default', roleOverride: null, isAdmin: false, balance: 0, regDate: new Date(now() - 20 * 864e5).toISOString(), lastActivity: new Date(now() - 12 * 864e5).toISOString(), actions: 9, operations: 2, blockedBot: true, blockedAt: new Date(now() - 3 * 864e5).toISOString() },
];

const errors = [
  { key: 'a1b2c3d4', module: 'Media', type: 'ToolUnavailableError', message: 'Системный компонент "gs" не установлен на сервере.', count: 7, newCount: 4, usersCount: 3, firstAt: new Date(now() - 6 * 864e5).toISOString(), lastAt: new Date(now() - 2 * 36e5).toISOString(), lastId: 12 },
  { key: 'e5f6a7b8', module: 'Network', type: 'TimeoutError', message: 'Превышено время ожидания ответа от хоста', count: 2, newCount: 0, usersCount: 2, firstAt: new Date(now() - 3 * 864e5).toISOString(), lastAt: new Date(now() - 28 * 36e5).toISOString(), lastId: 9 },
];

const feedback = [
  { id: 2, userId: 123456789, username: '@testuser', name: 'Test User', status: 'new', createdAt: new Date(now() - 5 * 36e5).toISOString(), updatedAt: new Date(now() - 5 * 36e5).toISOString(), messages: [{ from: 'user', text: 'Бот отличный, но хочу больше видео эффектов!', at: new Date(now() - 5 * 36e5).toISOString() }] },
  { id: 1, userId: 111222333, username: '@premium1', name: 'Premium User', status: 'answered', createdAt: new Date(now() - 30 * 36e5).toISOString(), updatedAt: new Date(now() - 20 * 36e5).toISOString(), messages: [{ from: 'user', text: 'Не работает кнопка скачивания в сжатии PDF.', at: new Date(now() - 30 * 36e5).toISOString() }, { from: 'admin', text: 'Спасибо, уже исправили!', at: new Date(now() - 20 * 36e5).toISOString() }] },
];

const sections = [
  { id: 'developer', label: '💻 Разработчикам', enabled: true }, { id: 'documents', label: '📄 Документы', enabled: true },
  { id: 'video', label: '🎥 Видео', enabled: true }, { id: 'audio', label: '🎵 Аудио', enabled: true },
  { id: 'images', label: '🖼 Изображения', enabled: true }, { id: 'network', label: '🌐 Сеть', enabled: true },
  { id: 'fun', label: '🎉 Развлечения', enabled: true }, { id: 'utilities', label: '🧮 Утилиты', enabled: true },
];

const content = {
  cities: { label: '🏙 Города', items: ['Москва', 'Киев', 'Харьков', 'Лондон', 'Париж'] },
  hangmanWords: { label: '🪢 Слова (Виселица)', items: ['ПРОГРАММА', 'КОМПЬЮТЕР', 'ТЕЛЕФОН'] },
  truth: { label: '🙈 Правда - вопросы', items: ['Что самое неловкое вы делали на людях?'] },
  dare: { label: '🔥 Действие - задания', items: ['Спойте припев любой песни'] },
};

const audit = [
  { id: 2, adminId: 786419802, action: 'availability.set', target: 'network', details: { enabled: true }, at: now() - 36e5 },
  { id: 1, adminId: 786419802, action: 'user.update', target: '123456789', details: { balance: { from: 1000, to: 1500 } }, at: now() - 5 * 36e5 },
];

let broadcastState = null;

function pageOf(items, p = {}) {
  const limit = Number(p.limit) || 30;
  const offset = Number(p.offset) || 0;
  return { total: items.length, items: items.slice(offset, offset + limit) };
}

function simulate(task) {
  const timer = setTimeout(() => {
    if (task.status !== 'queued') return;
    task.status = 'processing';
    setTimeout(() => {
      if (task.status !== 'processing') return;
      const isText = ['net', 'dev'].includes(task._cat) || task._textResult;
      task.status = 'completed';
      task.finishedAt = now();
      task.result = isText
        ? { files: [], zipUrl: null, texts: [{ text: `*${task.toolName}*\n\n✅ Демо-результат для «${task.fileName}».\nВ рабочем режиме здесь ответ реального инструмента.`, markdown: true }] }
        : { files: [{ name: `${(task.fileName || 'result').replace(/\.[^.]+$/, '')}-result.txt`, size: 1024, kind: null, url: URL.createObjectURL(new Blob([`Демо-файл для ${task.fileName}`], { type: 'text/plain' })), previewUrl: null }], zipUrl: null, texts: [] };
    }, 1800);
  }, 700);
  task._timer = timer;
}

const adminOnly = () => { if (!me.isAdmin) throw new ApiError('Недостаточно прав.', 403, 'forbidden'); };

export const demoApi = {
  async me() { await wait(150); return { ...me }; },
  async config() {
    await wait(100);
    return {
      version: '2.8.0-demo', bot: 'toolkit_tgbot', maxUploadMb: 100, storageMinutes: 15, maxFilesPerTask: 10, links: { dev: '', log: '', tos: '', priv: '' },
      serverTools: null, // null = в демо любой "серверный" инструмент считается доступным
      disabledTools: [],
      commands: [['/tomp3', 'Видео или голосовое в MP3'], ['/cat', 'Случайный котик'], ['/caesar', 'Шифр Цезаря: /caesar +3 текст'], ['/toupper', 'ВЕРХНИЙ РЕГИСТР']],
    };
  },
  async chatFiles() {
    return [
      { id: 1, name: 'render_project.mp4', size: 2.4 * 1048576, leftMinutes: 12 },
      { id: 2, name: 'voice_042.ogg', size: 180 * 1024, leftMinutes: 5 },
      { id: 3, name: 'scan.pdf', size: 1.2 * 1048576, leftMinutes: 8 },
    ];
  },
  async tasks() { return tasks.slice().sort((a, b) => b.createdAt - a.createdAt).map(clean); },
  async task(id) { const t = tasks.find((x) => x.id === id); if (!t) throw new ApiError('Задача не найдена.', 404, 'not_found'); return clean(t); },
  async createTask({ toolId, params, text, url, files = [], chatFileIds = [], onProgress, signal }) {
    const total = files.reduce((s, f) => s + f.size, 0);
    for (let p = 0; p <= 100; p += 20) {
      if (signal?.aborted) throw new ApiError('Загрузка отменена', 0, 'aborted');
      onProgress?.({ percent: p, speed: 3 * 1048576 });
      // eslint-disable-next-line no-await-in-loop
      await wait(total > 0 || chatFileIds.length ? 180 : 40);
    }
    const tool = state.catalog.byId.get(toolId);
    const task = {
      id: `demo_${taskSeq++}`, toolId, toolName: tool.name, status: 'queued', fileName: files[0]?.name || (chatFileIds.length ? 'Файл из чата' : (text || url || 'Запрос').slice(0, 80)),
      fileSize: total, params: params || {}, text: text || '', url: url || '', error: null, createdAt: now(), updatedAt: now(), finishedAt: null,
      expiresAt: now() + 15 * MIN, filesExpired: false, canRetry: false, result: null, _cat: tool.cat, _textResult: tool.input !== 'file',
    };
    tasks.unshift(task);
    simulate(task);
    return clean(task);
  },
  async cancelTask(id) { const t = tasks.find((x) => x.id === id); if (t) { clearTimeout(t._timer); t.status = 'cancelled'; t.canRetry = true; t.finishedAt = now(); } return clean(t); },
  async retryTask(id) {
    const old = tasks.find((x) => x.id === id);
    const task = { ...old, id: `demo_${taskSeq++}`, status: 'queued', error: null, createdAt: now(), result: null, canRetry: false };
    tasks.unshift(task);
    simulate(task);
    return clean(task);
  },
  async deleteTask(id) { const i = tasks.findIndex((x) => x.id === id); if (i >= 0) tasks.splice(i, 1); return { ok: true }; },
  async sendTask() { await wait(300); return { ok: true }; },

  admin: {
    async overview() { adminOnly(); return { users: users.length, active24h: 2, premium: 1, blocked: 1, errorsNew: 4, feedbackNew: 1, tasks24h: tasks.length, tasksActive: tasks.filter((t) => ['queued', 'processing'].includes(t.status)).length }; },
    async users(p = {}) {
      adminOnly();
      let list = users.slice();
      const q = String(p.q || '').toLowerCase().replace(/^@/, '');
      if (q) list = list.filter((u) => String(u.id).includes(q) || (u.username || '').toLowerCase().includes(q) || u.name.toLowerCase().includes(q));
      if (p.role) list = list.filter((u) => u.role === p.role);
      if (p.blocked === '1') list = list.filter((u) => u.blockedBot);
      const sorters = { recent: (a, b) => Date.parse(b.lastActivity) - Date.parse(a.lastActivity), new: (a, b) => Date.parse(b.regDate) - Date.parse(a.regDate), actions: (a, b) => b.actions - a.actions, operations: (a, b) => b.operations - a.operations, balance: (a, b) => b.balance - a.balance };
      list.sort(sorters[p.sort] || sorters.recent);
      return pageOf(list, p);
    },
    async patchUser(id, body) {
      adminOnly();
      const u = users.find((x) => String(x.id) === String(id));
      if (body.balance !== undefined) u.balance = Math.round(Number(body.balance));
      if (body.role !== undefined) {
        if (u.isAdmin) throw new ApiError('Роль администратора задаётся в ADMIN_ID и здесь не меняется.', 400);
        u.roleOverride = body.role === 'auto' ? null : body.role;
        u.role = body.role === 'auto' ? 'default' : body.role;
      }
      return { ...u };
    },
    async errorMeta() { adminOnly(); return { modules: ['Media', 'Network', 'Fun', 'Documents', 'Bot'], retentionDays: 20, newCount: 4 }; },
    async errorItem(id) { adminOnly(); const g = errors.find((e) => String(e.lastId) === String(id)) || errors[0]; return { id: g.lastId, userId: 123456789, module: g.module, type: g.type, message: g.message, status: g.newCount ? 'new' : 'done', createdAt: g.lastAt, stack: `${g.type}: ${g.message}\n    at runTool (src/web/toolRunners.js)`, context: {} }; },
    async errors(p = {}) {
      adminOnly();
      if (p.view === 'list') return pageOf(errors.map((g) => ({ id: g.lastId, userId: 123456789, module: g.module, type: g.type, message: g.message, status: g.newCount ? 'new' : 'done', createdAt: g.lastAt })), p);
      return pageOf(errors.filter((e) => (!p.module || e.module === p.module) && (!p.status || (p.status === 'new' ? e.newCount > 0 : e.newCount === 0)) && (!p.q || e.message.toLowerCase().includes(String(p.q).toLowerCase()))), p);
    },
    async errorGroup(fp) { adminOnly(); const g = errors.find((e) => e.key === fp); return { group: g, latest: { id: g.lastId, userId: 123456789, module: g.module, type: g.type, message: g.message, status: g.newCount ? 'new' : 'done', createdAt: g.lastAt, stack: `${g.type}: ${g.message}\n    at runTool (src/web/toolRunners.js:382:5)\n    at async process_ (src/web/tasks.js:150:20)`, context: { callback: 'media:tool:compressPdf' } } }; },
    async setGroupStatus(fp, status) { adminOnly(); const g = errors.find((e) => e.key === fp); g.newCount = status === 'done' ? 0 : g.count; return { changed: g.count }; },
    async deleteGroup(fp) { adminOnly(); const i = errors.findIndex((e) => e.key === fp); if (i >= 0) errors.splice(i, 1); return { removed: 1 }; },
    async setErrorStatus() { adminOnly(); return { ok: true }; },
    async deleteError() { adminOnly(); return { ok: true }; },
    async clearErrors() { adminOnly(); errors.length = 0; return { ok: true }; },
    async availability() { adminOnly(); return sections.map((s) => ({ ...s })); },
    async setAvailability(id, enabled) { adminOnly(); sections.find((s) => s.id === id).enabled = enabled; return { id, enabled }; },
    async feedback(p = {}) { adminOnly(); return pageOf(feedback.filter((f) => !p.status || f.status === p.status), p); },
    async feedbackItem(id) { adminOnly(); return { ...feedback.find((f) => String(f.id) === String(id)) }; },
    async reply(id, text) { adminOnly(); const f = feedback.find((x) => String(x.id) === String(id)); f.messages.push({ from: 'admin', text, at: new Date().toISOString() }); f.status = 'answered'; return { ...f }; },
    async broadcast() { adminOnly(); return { audiences: { all: { label: 'Все пользователи', count: 4 }, premium: { label: 'Только Premium', count: 1 }, default: { label: 'Только обычные', count: 2 }, active: { label: 'Не блокировали бота', count: 3 } }, status: broadcastState }; },
    async startBroadcast(text, audience) {
      adminOnly();
      broadcastState = { status: 'running', audience, total: 4, sent: 0, failed: 0, blocked: 0, startedAt: now(), finishedAt: null, preview: text.slice(0, 80) };
      const step = setInterval(() => {
        broadcastState.sent += 1;
        if (broadcastState.sent >= broadcastState.total) { broadcastState.status = 'done'; broadcastState.finishedAt = now(); clearInterval(step); }
      }, 500);
      return { ...broadcastState };
    },
    async content() { adminOnly(); return Object.entries(content).map(([key, v]) => ({ key, label: v.label, game: '', count: v.items.length })); },
    async contentItem(key) { adminOnly(); return { key, label: content[key].label, items: content[key].items.slice() }; },
    async saveContent(key, items) { adminOnly(); content[key].items = items.slice(); return { key, count: items.length }; },
    async audit(p = {}) { adminOnly(); return pageOf(audit, p); },
  },
};

function clean(task) {
  const { _timer, _cat, _textResult, ...rest } = task;
  return JSON.parse(JSON.stringify({ ...rest, canRetry: ['error', 'cancelled'].includes(task.status) }));
}
