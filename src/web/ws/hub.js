const { WebSocketServer } = require('ws');
const { validateInitData } = require('../auth');
const { getConfig } = require('../config');
const { isAdminId } = require('../../utils/admins');

// Общий WebSocket-слой Mini App (путь /ws). Покеру нужен постоянный канал; потом на нём же могут жить другие игры.
//   1. клиент открывает /ws и в течение 5 секунд шлёт { t: 'auth', initData } (initData не попадает в URL и логи nginx);
//   2. после { t: 'ready' } сообщения вида { t: '<пространство>.<действие>', ... } уходят в зарегистрированные обработчики;
//   3. у пользователя одно активное соединение: новое вытесняет старое ({ t: 'replaced' });
//   4. защита: лимит размера сообщения, лимит скорости (токен-бакет), лимит соединений с одного IP, пинг-понг раз в 25 с.

const AUTH_TIMEOUT_MS = 5000;
const PING_MS = 25000;
const MAX_PAYLOAD = 8 * 1024;
const MAX_PER_IP = 10;
const RATE = { perSecond: 25, burst: 60 };

const handlers = new Map(); // пространство -> async (userId, msg, conn) => void
const closeListeners = [];
const byUser = new Map();
const perIp = new Map();
let wss = null;
let pingTimer = null;

const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';

function register(namespace, handler) { handlers.set(namespace, handler); }
function onClose(fn) { closeListeners.push(fn); }

function send(userId, message) {
  const conn = byUser.get(userId);
  if (!conn || conn.ws.readyState !== 1) return false;
  if (conn.ws.bufferedAmount > 1024 * 1024) { conn.ws.terminate(); return false; } // клиент не успевает читать
  conn.ws.send(JSON.stringify(message));
  return true;
}
const isOnline = (userId) => Boolean(byUser.get(userId) && byUser.get(userId).ws.readyState === 1);
const ipOf = (userId) => byUser.get(userId)?.ip || null;

function authenticate(initData) {
  const cfg = getConfig();
  const result = validateInitData(initData, cfg.botToken, cfg.authMaxAgeSec);
  if (result) return { id: result.user.id, name: result.user.first_name || result.user.username || 'Игрок', isAdmin: isAdminId(result.user.id) };
  if (cfg.devUserId && !initData) return { id: cfg.devUserId, name: 'Dev', isAdmin: isAdminId(cfg.devUserId) };
  return null;
}

function attach(server) {
  wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
  server.on('upgrade', (req, socket, head) => {
    let path = '';
    try { path = new URL(req.url, 'http://localhost').pathname; } catch (err) { /* битый URL */ }
    if (path !== '/ws') { socket.destroy(); return; }
    const ip = clientIp(req);
    if ((perIp.get(ip) || 0) >= MAX_PER_IP) { socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, ip));
  });
  pingTimer = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) { ws.terminate(); return; }
      ws.isAlive = false;
      try { ws.ping(); } catch (err) { /* сокет уже закрыт */ }
    });
  }, PING_MS);
  pingTimer.unref?.();
  return wss;
}

function onConnection(ws, ip) {
  perIp.set(ip, (perIp.get(ip) || 0) + 1);
  const conn = { ws, ip, userId: null, tokens: RATE.burst, last: Date.now() };
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  const authTimer = setTimeout(() => { if (!conn.userId) ws.close(4001, 'auth timeout'); }, AUTH_TIMEOUT_MS);

  ws.on('message', async (raw) => {
    const nowT = Date.now();
    conn.tokens = Math.min(RATE.burst, conn.tokens + ((nowT - conn.last) / 1000) * RATE.perSecond);
    conn.last = nowT;
    if (conn.tokens < 1) { ws.close(4008, 'rate limit'); return; }
    conn.tokens -= 1;

    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (err) { return; }
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string' || msg.t.length > 40) return;

    if (!conn.userId) {
      if (msg.t !== 'auth') { ws.close(4001, 'auth required'); return; }
      const user = authenticate(typeof msg.initData === 'string' ? msg.initData : '');
      if (!user) { ws.send(JSON.stringify({ t: 'error', code: 'unauthorized' })); ws.close(4003, 'unauthorized'); return; }
      clearTimeout(authTimer);
      const old = byUser.get(user.id);
      if (old && old !== conn) { try { old.ws.send(JSON.stringify({ t: 'replaced' })); old.ws.close(4000, 'replaced'); } catch (err) { /* уже закрыт */ } old.replaced = true; }
      conn.userId = user.id; conn.name = user.name; conn.isAdmin = user.isAdmin;
      byUser.set(user.id, conn);
      ws.send(JSON.stringify({ t: 'ready', userId: user.id }));
      return;
    }
    if (msg.t === 'ping') { ws.send(JSON.stringify({ t: 'pong', ts: msg.ts })); return; }
    const [ns] = msg.t.split('.');
    const handler = handlers.get(ns);
    if (!handler) return;
    try { await handler(conn.userId, msg, conn); } catch (err) { console.error('ws handler error:', err.message); }
  });

  ws.on('close', () => {
    clearTimeout(authTimer);
    perIp.set(ip, Math.max(0, (perIp.get(ip) || 1) - 1));
    if (conn.userId && byUser.get(conn.userId) === conn) {
      byUser.delete(conn.userId);
      closeListeners.forEach((fn) => { try { fn(conn.userId); } catch (err) { console.error('ws close listener error:', err.message); } });
    }
  });
  ws.on('error', () => {});
}

function close() {
  clearInterval(pingTimer);
  if (wss) { wss.clients.forEach((ws) => ws.close(1001, 'server shutdown')); wss.close(); }
}

module.exports = { attach, register, onClose, send, isOnline, ipOf, close, _byUser: byUser };
