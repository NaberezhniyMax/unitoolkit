import { ApiError } from './api.js';
import { state } from './state.js';

/* Демо-режим: тот же интерфейс, что у реального API, но всё в памяти страницы.
   Включается автоматически вне Telegram без сервера или параметром ?demo=1 -
   чтобы можно было посмотреть и отладить интерфейс без бэкенда. */

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now();
const MIN = 60000;

// ?demo=1&role=user - посмотреть интерфейс глазами обычного пользователя (без админских разделов).
const asUser = new URLSearchParams(window.location.search).get('role') === 'user';
const me = {
  id: 786419802, name: 'Демо-пользователь', username: '@demo', photoUrl: null, lang: 'ru', role: asUser ? 'default' : 'admin', isAdmin: !asUser, balance: 5500,
  accrual: { amount: 500, msUntilNext: 3 * 60 * MIN + 12 * MIN }, stats: { actions: 214, operations: 63 },
  premium: { active: false, until: null, manual: false }, limits: { maxUploadMb: 500, baseMaxUploadMb: 100, premiumMaxUploadMb: 500 },
};

const tasks = [];
let demoEpicSub = false;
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

const demoTools = (names) => names.map((name, i) => ({ id: `${name}${i}`, name, enabled: true }));
const sections = [
  { id: 'developer', label: '💻 Разработчикам', enabled: true, tools: demoTools(['Хеш', 'UUID', 'Base64', 'Шифр Цезаря']) },
  { id: 'documents', label: '📄 Документы', enabled: true, tools: demoTools(['PDF: объединить', 'PDF: сжать', 'Word в PDF', 'В Markdown']) },
  { id: 'video', label: '🎥 Видео', enabled: true, tools: demoTools(['Видео в кружок', 'Видео в GIF', 'Сжать видео']) },
  { id: 'audio', label: '🎵 Аудио', enabled: true, tools: demoTools(['Аудио в текст', 'Обрезать аудио']) },
  { id: 'images', label: '🖼 Изображения', enabled: true, tools: demoTools(['Убрать фон', 'Сжать фото', 'Фото в стикер']) },
  { id: 'network', label: '🌐 Сеть', enabled: true, tools: demoTools(['Ping', 'DNS', 'WHOIS']) },
  { id: 'fun', label: '🎉 Развлечения', enabled: true, tools: demoTools(['Случайный кот', 'Отмазка']) },
  { id: 'utilities', label: '🧮 Утилиты', enabled: true, tools: demoTools(['QR-код', 'Штрихкод', 'TikTok', 'Steam']) },
];

let demoPayments = [
  { id: 3, userId: 123456789, username: '@testuser', name: 'Test User', method: 'bank', kind: 'premium', amount: 100, currency: 'UAH', comment: 'Прем для @testuser', status: 'pending', recurring: false, threadId: null, createdAt: now() - 25 * 60000, resolvedAt: null, resolvedBy: null },
  { id: 2, userId: 111222333, username: '@premium1', name: 'Premium User', method: 'stars', kind: 'premium', amount: 150, currency: 'XTR', comment: null, status: 'paid', recurring: true, threadId: null, createdAt: now() - 3 * 864e5, resolvedAt: null, resolvedBy: null },
  { id: 1, userId: 555000111, username: null, name: 'Анна', method: 'bank', kind: 'premium', amount: 100, currency: 'UAH', comment: 'Прем для ID 555000111', status: 'approved', recurring: false, threadId: null, createdAt: now() - 9 * 864e5, resolvedAt: now() - 9 * 864e5 + 3600000, resolvedBy: 786419802 },
];

const content = {
  cities: { label: '🏙 Города', items: ['Москва', 'Киев', 'Харьков', 'Лондон', 'Париж'] },
  hangmanWords: { label: '🪢 Слова (Виселица)', items: ['ПРОГРАММА', 'КОМПЬЮТЕР', 'ТЕЛЕФОН'] },
  wordleWords: { label: '🔤 Слова (Вордл, 5 букв)', items: ['книга', 'дождь', 'ложка'] },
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

const demoLimits = [
  { key: 'maxUploadMb', label: 'Макс. размер файла (МБ)', group: 'upload', env: 'WEBAPP_MAX_UPLOAD_MB', min: 1, max: 4096, value: 100, baseValue: 100, overridden: false },
  { key: 'premiumMaxUploadMb', label: 'Макс. размер файла для Premium (МБ)', group: 'upload', env: 'WEBAPP_PREMIUM_MAX_UPLOAD_MB', min: 1, max: 4096, value: 500, baseValue: 500, overridden: false },
  { key: 'storageMinutes', label: 'Хранение результатов (минут)', group: 'upload', env: 'WEBAPP_STORAGE_MINUTES', min: 1, max: 1440, value: 15, baseValue: 15, overridden: false },
  { key: 'accrualAmount', label: 'Начисление баланса (обычные)', group: 'economy', env: 'ACCRUAL_AMOUNT', min: 0, max: 1000000, value: 500, baseValue: 500, overridden: false },
  { key: 'premiumAccrualAmount', label: 'Начисление баланса (Premium)', group: 'economy', env: 'PREMIUM_ACCRUAL_AMOUNT', min: 0, max: 1000000, value: 1000, baseValue: 1000, overridden: false },
];

const adminOnly = () => { if (!me.isAdmin) throw new ApiError('Недостаточно прав.', 403, 'forbidden'); };

export const demoApi = {
  async me() { await wait(150); return { ...me }; },
  async config() {
    await wait(100);
    return {
      version: '2.8.0-demo', bot: 'toolkit_tgbot', maxUploadMb: 100, premiumMaxUploadMb: 500, storageMinutes: 15, maxFilesPerTask: 10, links: { dev: 'https://telegra.ph/DevBlog-08-11', log: 'https://telegra.ph/Changelog-08-15-12', tos: 'https://telegra.ph/Terms-of-Service-Toolkit-08-11', priv: 'https://telegra.ph/Privacy-Policy-Toolkit-08-11' },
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
  async instant(toolId) {
    await wait(500);
    const tool = state.catalog.byId.get(toolId);
    const text = toolId === 'cat' ? null : `Демо-результат «${tool?.name || toolId}» №${taskSeq}.`;
    const task = {
      id: `demo_${taskSeq++}`, toolId, toolName: tool?.name || toolId, status: 'completed', fileName: 'Запрос', fileSize: 0, params: {}, text: '', url: '', error: null,
      createdAt: now(), updatedAt: now(), finishedAt: now(), expiresAt: now() + 15 * MIN, filesExpired: false, canRetry: false,
      result: text
        ? { files: [{ name: `${toolId}.txt`, size: text.length, synthetic: true, kind: null, url: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), previewUrl: null }], zipUrl: null, texts: [{ text, markdown: false }] }
        : { files: [{ name: 'cat.txt', size: 12, kind: null, url: URL.createObjectURL(new Blob(['Демо-котик'], { type: 'text/plain' })), previewUrl: null }], zipUrl: null, texts: [] },
    };
    tasks.unshift(task);
    return { task: clean(task), reused: false };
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

  async view(toolId, tab, { sort = 'default', offset = 0, limit = 30, currency = 'usd' } = {}) {
    await wait(350);
    if (toolId === 'epic' && tab === 'free') return { items: [{ title: 'Демо: бесплатно сейчас', price: 'Бесплатно', free: true, priceNum: 0, note: 'Успейте забрать до 20.11', url: 'https://store.epicgames.com/' }, { title: 'Демо: скоро', upcoming: true, priceNum: null, note: 'Станет бесплатной 21.11 - 28.11', url: 'https://store.epicgames.com/' }], total: 2, offset: 0, hasMore: false, updatedAt: now() };
    const all = Array.from({ length: 75 }, (_, i) => ({ title: `Демо-игра ${i + 1}`, priceNum: (4.99 + ((i * 7) % 40)) * (currency === 'uah' ? 41 : 1), price: `${currency === 'uah' ? '₴' : '$'}${((4.99 + ((i * 7) % 40)) * (currency === 'uah' ? 41 : 1)).toFixed(2)}`, oldPrice: `${currency === 'uah' ? '₴' : '$'}${((14.99 + i) * (currency === 'uah' ? 41 : 1)).toFixed(2)}`, discount: 20 + (i % 60), url: 'https://store.steampowered.com/' }));
    if (sort === 'priceAsc') all.sort((a, b) => a.priceNum - b.priceNum);
    if (sort === 'priceDesc') all.sort((a, b) => b.priceNum - a.priceNum);
    if (sort === 'discount') all.sort((a, b) => b.discount - a.discount);
    return { items: all.slice(offset, offset + limit), total: all.length, offset, hasMore: offset + limit < all.length, updatedAt: now() };
  },
  async epicSubscription() { return { subscribed: demoEpicSub }; },
  async setEpicSubscription(enabled) { demoEpicSub = Boolean(enabled); return { subscribed: demoEpicSub }; },

  poker: new Proxy({}, { get: () => async () => { throw new ApiError('Покер доступен только при подключении к серверу.', 501, 'demo'); } }),
  fakechat: new Proxy({}, { get: () => async () => { throw new ApiError('Фейк-переписка доступна только при подключении к серверу.', 501, 'demo'); } }),

  durak: new Proxy({}, { get: () => async () => { throw new ApiError('Дурак доступен только при подключении к серверу.', 501, 'demo'); } }),

  pvp: new Proxy({}, { get: () => async () => { throw new ApiError('Эта игра доступна только при подключении к серверу.', 501, 'demo'); } }),

  games: {
    async flags() { return { disabled: [] }; },
    async wallet() { return { balance: me.balance, minBet: 10, presets: [10, 100, 500, 1000], accrual: me.accrual }; },
    async wordleHint(token) {
      const [, answer, t, h = '0'] = token.split(':');
      const n = Number(h);
      const hint = n === 0 ? { kind: 'category', text: 'Демо-категория' } : { kind: 'letter', pos: n - 1, letter: answer[n - 1] };
      return { hint, left: Math.max(0, 3 - n), token: `demo:${answer}:${t}:${n + 1}` };
    },
    async wordleNew() { const words = ['книга', 'дождь', 'ложка', 'метро']; return { token: `demo:${words[Math.floor(Math.random() * words.length)]}:0:0`, length: 5, maxTries: 6, hints: 4 }; },
    async wordleGuess(token, guess) {
      const [, answer, t, h = '0'] = token.split(':');
      const g = String(guess).toLowerCase();
      if (!/^[а-я]{5}$/.test(g)) throw new ApiError('Нужно слово из 5 русских букв.', 422, 'invalid_word');
      const marks = [...g].map((ch, i) => (ch === answer[i] ? 'correct' : answer.includes(ch) ? 'present' : 'absent'));
      const tries = Number(t) + 1;
      const solved = g === answer;
      const done = solved || tries >= 6;
      return { marks, tries, solved, done, answer: done ? answer : null, token: done ? null : `demo:${answer}:${tries}:${h}` };
    },
    async slotsPaytable() { return { symbols: [['7️⃣', 50], ['💎', 20], ['🔔', 10], ['🍇', 5], ['🍋', 3], ['🍒', 2]].map(([icon, payout]) => ({ icon, payout })) }; },
    async slotsSpin(bet) {
      if (!Number.isInteger(Number(bet)) || bet < 10 || bet > me.balance) throw new ApiError('Некорректная ставка.', 400, 'bad_request');
      const icons = ['🍒', '🍋', '🍇', '🔔', '💎', '7️⃣'];
      const reels = [0, 1, 2].map(() => icons[Math.floor(Math.random() * icons.length)]);
      const same = new Set(reels).size;
      const kind = same === 1 ? 'jackpot' : same === 2 ? 'push' : 'lose';
      const delta = kind === 'jackpot' ? bet * 5 - bet : kind === 'push' ? 0 : -bet;
      me.balance += delta;
      return { reels, kind, bet, delta, balance: me.balance };
    },
    async rouletteSpin(bets) {
      const total = bets.reduce((s, b) => s + b.amount, 0);
      if (!bets.length || total > me.balance) throw new ApiError('Недостаточно средств на балансе.', 400, 'bad_request');
      const number = Math.floor(Math.random() * 37);
      const red = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];
      const color = number === 0 ? 'green' : red.includes(number) ? 'red' : 'black';
      const pays = { straight: 35, color: 1, parity: 1, half: 1, dozen: 2, column: 2 };
      const wins = (b) => ({ straight: number === b.value, color: number && color === b.value, parity: number && (number % 2 === 0) === (b.value === 'even'), half: number && (b.value === 'low' ? number <= 18 : number >= 19), dozen: number && Math.ceil(number / 12) === b.value, column: number && number % 3 === b.value % 3 }[b.type]);
      const results = bets.map((b) => ({ ...b, won: Boolean(wins(b)), payout: wins(b) ? b.amount * (pays[b.type] + 1) : 0 }));
      const payout = results.reduce((s, r) => s + r.payout, 0);
      me.balance += payout - total;
      return { number, color, results, totalBet: total, payout, delta: payout - total, balance: me.balance };
    },
    async bjState() { return { status: 'idle', balance: me.balance }; },
    async bjDeal() { throw new ApiError('Блэкджек доступен только при подключении к серверу.', 501, 'demo'); },
    async bjHit() { throw new ApiError('Блэкджек доступен только при подключении к серверу.', 501, 'demo'); },
    async bjStand() { throw new ApiError('Блэкджек доступен только при подключении к серверу.', 501, 'demo'); },
    async tod(mode) { const m = mode || (Math.random() < 0.5 ? 'truth' : 'dare'); return { mode: m, text: m === 'truth' ? content.truth.items[0] : content.dare.items[0] }; },
    async citiesMove(city, letter) {
      const first = String(city).trim().toLowerCase()[0];
      if (letter && first !== String(letter).toLowerCase()) return { ok: false, reason: `Город должен начинаться на букву «${String(letter).toUpperCase()}».` };
      return { ok: true, city, bot: 'Астрахань', nextLetter: 'Н' };
    },
    async citiesHint() { return { hint: 'Новосибирск' }; },
  },

  premium: {
    async info() {
      await wait(200);
      const pending = demoPayments.find((p) => p.method === 'bank' && p.status === 'pending' && p.userId === me.id);
      return { active: me.premium.active, until: me.premium.until, manual: Boolean(me.premium.manual), forever: Boolean(me.premium.forever), admin: me.role === 'admin',
        price: { stars: 150, days: 30 }, payAvailable: true,
        bank: { url: 'https://example.com/jar', amount: 100, currency: 'UAH', comment: `Прем для ${me.username || `ID ${me.id}`}`, pending: pending ? { id: pending.id, createdAt: pending.createdAt } : null },
        limits: { default: { maxUploadMb: 100, accrualAmount: 500, accrualHours: 4 }, premium: { maxUploadMb: 500, accrualAmount: 1000, accrualHours: 4 } } };
    },
    async invoice() { await wait(300); return { link: 'https://t.me/$demo' }; },
    async bankClaim() {
      await wait(300);
      if (!demoPayments.some((p) => p.method === 'bank' && p.status === 'pending' && p.userId === me.id)) {
        demoPayments.unshift({ id: Math.max(0, ...demoPayments.map((p) => p.id)) + 1, userId: me.id, username: me.username, name: me.name, method: 'bank', kind: 'premium', amount: 100, currency: 'UAH', comment: `Прем для ${me.username}`, status: 'pending', recurring: false, threadId: null, createdAt: now(), resolvedAt: null, resolvedBy: null });
      }
      return { ok: true };
    },
  },
  donate: {
    async info() { await wait(200); return { amounts: [50, 100, 250, 500], min: 1, max: 10000, links: [{ title: 'Monobank (демо)', url: 'https://example.com/donate' }], starsAvailable: true }; },
    async invoice(amount) { if (!Number.isInteger(amount) || amount < 1) throw new ApiError('Недопустимая сумма.', 400); await wait(300); return { link: 'https://t.me/$demo' }; },
  },

  admin: {
    async limits() {
      adminOnly();
      return { items: demoLimits.map((l) => ({ ...l })), nginx: { path: '/etc/nginx/sites-available/toolkit', readable: true, nginxMb: 100, unlimited: false, defaulted: false, requiredMb: 5002, ok: false },
        providers: [
          { name: 'cloudconvert', configured: true, position: 1, cooldownUntil: now() + 5 * 60 * MIN, cooldownKind: 'exhausted', lastError: { message: 'CloudConvert: создание задачи: HTTP 402' }, stats: { ok: 41, failed: 2, exhausted: 1, local: 0 }, ops: [] },
          { name: 'ilovepdf', configured: true, position: 2, cooldownUntil: null, cooldownKind: null, lastError: null, stats: { ok: 12, failed: 0, exhausted: 0, local: 0 }, ops: [] },
          { name: 'local', configured: true, position: null, cooldownUntil: null, cooldownKind: null, lastError: null, stats: { ok: 0, failed: 0, exhausted: 0, local: 7 }, ops: [] },
        ] };
    },
    async saveLimits(values) {
      adminOnly();
      Object.entries(values).forEach(([key, v]) => { const l = demoLimits.find((x) => x.key === key); l.value = v === null ? l.baseValue : v; l.overridden = v !== null; });
      return { ok: true };
    },
    async resetProviders() { adminOnly(); return { providers: [] }; },
    async overview() { adminOnly(); return { users: users.length, active24h: 2, premium: 1, blocked: 1, errorsNew: 4, feedbackNew: 1, paymentsPending: demoPayments.filter((p) => p.status === 'pending').length, tasks24h: tasks.length, tasksActive: tasks.filter((t) => ['queued', 'processing'].includes(t.status)).length }; },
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
      if (body.premium !== undefined) {
        const { mode, until } = body.premium;
        if (mode === 'until' && !(Number(until) > now())) throw new ApiError('Дата окончания должна быть в будущем.', 400);
        u.premiumForever = mode === 'forever';
        u.premiumGrantUntil = mode === 'until' ? Number(until) : null;
        if (u.id === me.id) {
          me.premium = { active: mode !== 'none', until: u.premiumGrantUntil, manual: mode !== 'none', forever: u.premiumForever };
        } else if (!u.isAdmin) {
          u.role = mode === 'none' ? 'default' : 'premium';
        }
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
    async availability() { adminOnly(); return JSON.parse(JSON.stringify(sections)); },
    async setAvailability(id, enabled) { adminOnly(); sections.find((s) => s.id === id).enabled = enabled; return { id, enabled }; },
    async setToolAvailability(toolId, enabled) { adminOnly(); sections.flatMap((s) => s.tools).find((t) => t.id === toolId).enabled = enabled; return { id: toolId, enabled }; },
    async payments(p = {}) {
      adminOnly();
      const list = demoPayments.filter((x) => (!p.method || x.method === p.method) && (!p.status || x.status === p.status));
      return { ...pageOf(list, p), pending: demoPayments.filter((x) => x.status === 'pending').length };
    },
    async payment(id) { adminOnly(); return { ...demoPayments.find((x) => String(x.id) === String(id)) }; },
    async approvePayment(id) {
      adminOnly();
      const x = demoPayments.find((y) => String(y.id) === String(id));
      if (x.status !== 'pending') throw new ApiError('Заявка уже обработана (возможно, другим администратором).', 409);
      Object.assign(x, { status: 'approved', resolvedAt: now(), resolvedBy: me.id });
      return { ...x, delivered: true };
    },
    async rejectPayment(id) {
      adminOnly();
      const x = demoPayments.find((y) => String(y.id) === String(id));
      if (x.status !== 'pending') throw new ApiError('Заявка уже обработана (возможно, другим администратором).', 409);
      Object.assign(x, { status: 'rejected', resolvedAt: now(), resolvedBy: me.id });
      return { ...x, delivered: true };
    },
    async messagePayment(id) { adminOnly(); const x = demoPayments.find((y) => String(y.id) === String(id)); x.threadId = x.threadId || 1; return { ...x }; },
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
  const finished = task.finishedAt || now();
  return JSON.parse(JSON.stringify({ ...rest, canRetry: ['error', 'cancelled'].includes(task.status), expiresInMs: Math.max(0, finished + 15 * MIN - now()) }));
}
