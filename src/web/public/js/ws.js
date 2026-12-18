import { authValue } from './tg.js';

/* Клиент WebSocket (/ws). Авторизация - первым сообщением { t: 'auth', initData } (в URL данные не попадают).
   Сам переподключается с нарастающей паузой; запросы с ответом: request(type, payload) -> Promise (ack по id). */

const BACKOFF = [400, 800, 1500, 3000, 5000];
const ACK_TIMEOUT_MS = 8000;

export function createSocket({ onMessage, onStatus }) {
  let ws = null;
  let attempt = 0;
  let closedByUs = false;
  let ready = false;
  let nextId = 1;
  let pingTimer = 0;
  let retryTimer = 0;
  const pending = new Map();

  const setStatus = (status, detail) => { try { onStatus?.(status, detail); } catch (err) { /* обработчик клиента не должен ломать канал */ } };

  function open() {
    if (closedByUs) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    setStatus(attempt ? 'reconnecting' : 'connecting', { attempt });
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', initData: authValue() }));
    ws.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch (err) { return; }
      if (msg.t === 'ready') { ready = true; attempt = 0; setStatus('online'); startPing(); onMessage({ t: 'ready' }); return; }
      if (msg.t === 'pong') return;
      if (msg.t === 'replaced') { closedByUs = true; setStatus('replaced'); return; }
      if (msg.t === 'poker.ack' && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); clearTimeout(p.timer); p.resolve(msg); return; }
      onMessage(msg);
    };
    ws.onclose = () => {
      ready = false;
      clearInterval(pingTimer);
      pending.forEach((p) => { clearTimeout(p.timer); p.resolve({ ok: false, code: 'offline', error: 'Нет связи с сервером.' }); });
      pending.clear();
      if (closedByUs) return;
      const wait = BACKOFF[Math.min(attempt, BACKOFF.length - 1)];
      attempt += 1;
      setStatus('reconnecting', { attempt, wait });
      retryTimer = setTimeout(open, wait);
    };
    ws.onerror = () => {};
  }

  function startPing() {
    clearInterval(pingTimer);
    pingTimer = setInterval(() => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'ping', ts: Date.now() })); }, 20000);
  }

  function send(msg) {
    if (!ready || ws?.readyState !== 1) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }

  /** Запрос с подтверждением: резолвится ответом сервера { ok, error?, code? } (при обрыве - { ok: false, code: 'offline' }). */
  function request(type, payload = {}) {
    return new Promise((resolve) => {
      const id = `r${nextId}`;
      nextId += 1;
      if (!send({ t: type, id, ...payload })) { resolve({ ok: false, code: 'offline', error: 'Нет связи с сервером.' }); return; }
      const timer = setTimeout(() => { pending.delete(id); resolve({ ok: false, code: 'timeout', error: 'Сервер не ответил.' }); }, ACK_TIMEOUT_MS);
      pending.set(id, { resolve, timer });
    });
  }

  function reconnectNow() {
    if (closedByUs) return;
    if (ws && ws.readyState <= 1) return;
    clearTimeout(retryTimer);
    open();
  }

  function close() {
    closedByUs = true;
    clearInterval(pingTimer);
    clearTimeout(retryTimer);
    try { ws?.close(1000); } catch (err) { /* уже закрыт */ }
  }

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reconnectNow(); });
  window.addEventListener('online', reconnectNow);
  open();
  return { send, request, close, reconnectNow, isReady: () => ready };
}
