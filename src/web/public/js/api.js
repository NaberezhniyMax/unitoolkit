import { authValue } from './tg.js';

/* Клиент API бота. Все запросы подписываются initData Telegram (заголовок X-Init-Data). */

export class ApiError extends Error {
  constructor(message, status = 0, code = 'error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const headers = () => (authValue() ? { 'X-Init-Data': authValue() } : {});

async function request(method, path, body, signal) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { ...headers(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw new ApiError('Запрос отменён', 0, 'aborted');
    throw new ApiError('Нет связи с сервером. Проверьте интернет.', 0, 'network');
  }
  let data = null;
  try { data = await response.json(); } catch (err) { /* пустой ответ */ }
  if (!response.ok) throw new ApiError(data?.message || `Ошибка сервера (${response.status})`, response.status, data?.error || 'error');
  return data;
}

/** multipart-запрос (загрузка файлов): Content-Type с boundary браузер выставляет сам. */
async function form(method, path, body) {
  let response;
  try {
    response = await fetch(`/api${path}`, { method, headers: headers(), body });
  } catch (err) {
    throw new ApiError('Нет связи с сервером. Проверьте интернет.', 0, 'network');
  }
  let data = null;
  try { data = await response.json(); } catch (err) { /* пустой ответ */ }
  if (!response.ok) throw new ApiError(data?.message || `Ошибка сервера (${response.status})`, response.status, data?.error || 'error');
  return data;
}

/** Создание задачи: multipart с прогрессом загрузки. */
function createTask({ toolId, params, text, url, files = [], chatFileIds = [], order = [], onProgress, signal }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/tasks');
    Object.entries(headers()).forEach(([k, v]) => xhr.setRequestHeader(k, v));

    const form = new FormData();
    form.append('toolId', toolId);
    form.append('params', JSON.stringify(params || {}));
    if (text) form.append('text', text);
    if (url) form.append('url', url);
    form.append('fileNames', JSON.stringify(files.map((f) => f.name)));
    if (chatFileIds.length) form.append('chatFileIds', JSON.stringify(chatFileIds));
    if (order.length) form.append('order', JSON.stringify(order));
    files.forEach((file) => form.append('files', file, file.name));

    let lastLoaded = 0;
    let lastTime = Date.now();
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable || !onProgress) return;
      const now = Date.now();
      const speed = now > lastTime ? ((e.loaded - lastLoaded) / (now - lastTime)) * 1000 : 0;
      lastLoaded = e.loaded;
      lastTime = now;
      onProgress({ percent: (e.loaded / e.total) * 100, speed });
    };
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch (err) { /* не JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new ApiError(data?.message || `Ошибка сервера (${xhr.status})`, xhr.status, data?.error || 'error'));
    };
    xhr.onerror = () => reject(new ApiError('Нет связи с сервером. Проверьте интернет.', 0, 'network'));
    xhr.onabort = () => reject(new ApiError('Загрузка отменена', 0, 'aborted'));
    if (signal) signal.addEventListener('abort', () => xhr.abort());
    xhr.send(form);
  });
}

const query = (params) => {
  const q = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') q.set(k, v); });
  const s = q.toString();
  return s ? `?${s}` : '';
};

export const realApi = {
  me: () => request('GET', '/me'),
  config: () => request('GET', '/config'),
  chatFiles: () => request('GET', '/chat-files'),
  tasks: () => request('GET', '/tasks'),
  task: (id) => request('GET', `/tasks/${id}`),
  createTask,
  cancelTask: (id) => request('POST', `/tasks/${id}/cancel`),
  retryTask: (id) => request('POST', `/tasks/${id}/retry`),
  deleteTask: (id) => request('DELETE', `/tasks/${id}`),
  instant: (toolId) => request('POST', `/instant/${toolId}`, {}),
  sendTask: (id, asFile = false) => request('POST', `/tasks/${id}/send`, { asFile }),
  view: (toolId, tab, { refresh = false, sort = 'default', offset = 0, limit = 30, currency } = {}) => request('GET', `/view/${toolId}/${tab}?${new URLSearchParams({ sort, offset: String(offset), limit: String(limit), ...(currency ? { currency } : {}), ...(refresh ? { refresh: '1' } : {}) })}`),
  poker: {
    config: () => request('GET', '/poker/config'),
    create: (body) => request('POST', '/poker/create', body),
    join: (code, buyin) => request('POST', '/poker/join', { code, buyin }),
    table: (code) => request('GET', `/poker/table/${encodeURIComponent(code)}`),
    history: () => request('GET', '/poker/history'),
    hand: (id) => request('GET', `/poker/hand/${encodeURIComponent(id)}`),
    prefs: (patch) => request('POST', '/poker/prefs', patch),
  },
  crash: {
    state: () => request('GET', '/crash/state'),
    start: (bet, auto) => request('POST', '/crash/start', { bet, auto: auto || null }),
    cashout: (id) => request('POST', '/crash/cashout', { id }),
  },
  fakechat: {
    config: () => request('GET', '/fakechat/config'),
    wallpapers: () => request('GET', '/fakechat/wallpapers'),
    uploadWallpaper: (file) => { const f = new FormData(); f.append('file', file); return form('POST', '/fakechat/wallpapers', f); },
    deleteWallpaper: (id) => request('DELETE', `/fakechat/wallpapers/${encodeURIComponent(id)}`),
    parseScript: (script) => request('POST', '/fakechat/script/parse', { script }),
    serializeScript: (messages) => request('POST', '/fakechat/script/serialize', { messages }),
    render: (chat, avatarBlob) => {
      const f = new FormData();
      f.append('chat', JSON.stringify(chat));
      if (avatarBlob) f.append('avatar', avatarBlob, 'avatar.jpg');
      return form('POST', '/fakechat/render', f);
    },
  },
  epicSubscription: () => request('GET', '/epic/subscription'),
  setEpicSubscription: (enabled) => request('PUT', '/epic/subscription', { enabled }),
  durak: {
    mine: () => request('GET', '/durak/mine'),
    create: (settings) => request('POST', '/durak/rooms', settings),
    solo: (bots, turnSec) => request('POST', '/durak/solo', { bots, turnSec }),
    poll: (code, since, signal) => request('GET', `/durak/rooms/${code}${query({ since })}`, undefined, signal),
    join: (code) => request('POST', `/durak/rooms/${code}/join`),
    leave: (code) => request('POST', `/durak/rooms/${code}/leave`),
    addBot: (code) => request('POST', `/durak/rooms/${code}/bot`),
    kick: (code, seat) => request('POST', `/durak/rooms/${code}/kick`, { seat }),
    settings: (code, settings) => request('POST', `/durak/rooms/${code}/settings`, settings),
    start: (code) => request('POST', `/durak/rooms/${code}/start`),
    rematch: (code) => request('POST', `/durak/rooms/${code}/rematch`),
    action: (code, action) => request('POST', `/durak/rooms/${code}/action`, action),
  },
  // игры на двоих: type = 'ttt' (крестики-нолики) или 'bs' (морской бой)
  pvp: {
    mine: (type) => request('GET', `/pvp/${type}/mine`),
    create: (type, settings) => request('POST', `/pvp/${type}/rooms`, settings || {}),
    solo: (type, skill) => request('POST', `/pvp/${type}/solo`, { skill }),
    poll: (type, code, since, signal) => request('GET', `/pvp/${type}/rooms/${code}${query({ since })}`, undefined, signal),
    join: (type, code) => request('POST', `/pvp/${type}/rooms/${code}/join`),
    leave: (type, code) => request('POST', `/pvp/${type}/rooms/${code}/leave`),
    rematch: (type, code) => request('POST', `/pvp/${type}/rooms/${code}/rematch`),
    action: (type, code, action) => request('POST', `/pvp/${type}/rooms/${code}/action`, action),
  },
  games: {
    wallet: () => request('GET', '/games/wallet'),
    flags: () => request('GET', '/games/flags'),
    wordleNew: () => request('POST', '/games/wordle/new'),
    wordleGuess: (token, guess) => request('POST', '/games/wordle/guess', { token, guess }),
    wordleHint: (token) => request('POST', '/games/wordle/hint', { token }),
    slotsPaytable: () => request('GET', '/games/slots/paytable'),
    slotsSpin: (bet) => request('POST', '/games/slots/spin', { bet }),
    rouletteSpin: (bets) => request('POST', '/games/roulette/spin', { bets }),
    bjState: () => request('GET', '/games/blackjack/state'),
    bjDeal: (bet) => request('POST', '/games/blackjack/deal', { bet }),
    bjHit: () => request('POST', '/games/blackjack/hit'),
    bjStand: () => request('POST', '/games/blackjack/stand'),
    tod: (mode) => request('GET', `/games/tod${query({ mode })}`),
    citiesMove: (city, letter, used) => request('POST', '/games/cities/move', { city, letter, used }),
    citiesHint: (letter, used) => request('POST', '/games/cities/hint', { letter, used }),
  },
  premium: {
    info: () => request('GET', '/premium'),
    invoice: () => request('POST', '/premium/invoice', {}),
    bankClaim: () => request('POST', '/premium/bank/claim', {}),
  },
  donate: {
    info: () => request('GET', '/donate'),
    invoice: (amount) => request('POST', '/donate/invoice', { amount }),
  },
  admin: {
    // Проба загрузки: отправляет mb МБ нулей. Возвращает { status, fromApp, ok } - fromApp=false при 413 значит, что режет nginx.
    probe: async (mb) => {
      let response;
      try {
        response = await fetch('/api/admin/probe', { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/octet-stream' }, body: new Blob([new Uint8Array(mb * 1024 * 1024)]) });
      } catch (err) {
        throw new ApiError('Запрос оборвался до ответа сервера: проверьте связь и лимиты прокси.', 0, 'network');
      }
      const text = await response.text().catch(() => '');
      let json = null;
      try { json = JSON.parse(text); } catch (err) { /* не JSON - ответил не наш сервер */ }
      return { status: response.status, ok: response.ok, fromApp: Boolean(json), message: json?.message || '', server: /nginx/i.test(text) ? 'nginx' : '' };
    },
    overview: () => request('GET', '/admin/overview'),
    limits: () => request('GET', '/admin/limits'),
    saveLimits: (values) => request('PUT', '/admin/limits', { values }),
    resetProviders: () => request('POST', '/admin/providers/reset', {}),
    users: (p) => request('GET', `/admin/users${query(p)}`),
    patchUser: (id, body) => request('PATCH', `/admin/users/${id}`, body),
    errorMeta: () => request('GET', '/admin/errors/meta'),
    errors: (p) => request('GET', `/admin/errors${query(p)}`),
    errorItem: (id) => request('GET', `/admin/errors/${id}`),
    errorGroup: (fp) => request('GET', `/admin/errors/group/${fp}`),
    setGroupStatus: (fp, status) => request('POST', `/admin/errors/group/${fp}/status`, { status }),
    deleteGroup: (fp) => request('DELETE', `/admin/errors/group/${fp}`),
    setErrorStatus: (id, status) => request('POST', `/admin/errors/${id}/status`, { status }),
    deleteError: (id) => request('DELETE', `/admin/errors/${id}`),
    clearErrors: () => request('DELETE', '/admin/errors', { confirm: true }),
    availability: () => request('GET', '/admin/availability'),
    setAvailability: (id, enabled) => request('PUT', `/admin/availability/${id}`, { enabled }),
    setToolAvailability: (toolId, enabled) => request('PUT', `/admin/availability/tool/${toolId}`, { enabled }),
    payments: (p) => request('GET', `/admin/payments${query(p)}`),
    payment: (id) => request('GET', `/admin/payments/${id}`),
    approvePayment: (id) => request('POST', `/admin/payments/${id}/approve`, {}),
    rejectPayment: (id) => request('POST', `/admin/payments/${id}/reject`, {}),
    messagePayment: (id, text) => request('POST', `/admin/payments/${id}/message`, { text }),
    feedback: (p) => request('GET', `/admin/feedback${query(p)}`),
    feedbackItem: (id) => request('GET', `/admin/feedback/${id}`),
    reply: (id, text) => request('POST', `/admin/feedback/${id}/reply`, { text }),
    broadcast: () => request('GET', '/admin/broadcast'),
    startBroadcast: (text, audience) => request('POST', '/admin/broadcast', { text, audience, confirm: true }),
    content: () => request('GET', '/admin/content'),
    contentItem: (key) => request('GET', `/admin/content/${key}`),
    saveContent: (key, items) => request('PUT', `/admin/content/${key}`, { items }),
    audit: (p) => request('GET', `/admin/audit${query(p)}`),
    pokerTables: () => request('GET', '/admin/poker/tables'),
    pokerCloseTable: (id) => request('POST', `/admin/poker/tables/${encodeURIComponent(id)}/close`),
    pokerHand: (id) => request('GET', `/admin/poker/hands/${encodeURIComponent(id)}`),
    pokerSettings: () => request('GET', '/admin/poker/settings'),
    pokerSaveSettings: (patch) => request('PUT', '/admin/poker/settings', patch),
    pokerFlags: () => request('GET', '/admin/poker/flags'),
    pokerUser: (id) => request('GET', `/admin/poker/user/${encodeURIComponent(id)}`),
  },
};

/** Текущий API: реальный либо демо (подставляется в main.js). */
let active = realApi;
export const setApi = (impl) => { active = impl; };
export const api = new Proxy({}, { get: (_, key) => active[key] });

