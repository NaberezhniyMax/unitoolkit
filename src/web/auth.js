const crypto = require('crypto');
const { isAdminId } = require('../utils/admins');
const { getConfig } = require('./config');

/**
 * Проверяет подпись Telegram Mini App initData (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).
 * @returns {{ user: object, authDate: number, startParam: string|null }|null}
 */
function validateInitData(initData, botToken, maxAgeSec) {
  if (!initData || !botToken || typeof initData !== 'string' || initData.length > 4096) return null;

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return null;
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('\n');

  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computed = crypto.createHmac('sha256', secret).update(dataCheckString).digest();
  const given = Buffer.from(hash, 'hex');
  if (given.length !== computed.length || !crypto.timingSafeEqual(given, computed)) return null;

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || Date.now() / 1000 - authDate > maxAgeSec) return null;

  try {
    const user = JSON.parse(params.get('user') || 'null');
    if (!user || !Number.isSafeInteger(user.id)) return null;
    return { user, authDate, startParam: params.get('start_param') || null };
  } catch (err) {
    return null;
  }
}

/* ----------------------------------------------------------------- вход из обычного браузера
   Пользователь входит через Telegram Login Widget (подпись проверяет browserLogin.js), сервер выдаёт собственную
   подписанную сессию "web.<данные>.<подпись>". Она подставляется туда же, где обычно стоит initData
   (заголовок X-Init-Data / первое сообщение WebSocket), поэтому весь остальной код API работает без изменений. */

const WEB_PREFIX = 'web.';
const WEB_SESSION_TTL_SEC = 30 * 24 * 60 * 60;

function webSessionKey() {
  return crypto.createHash('sha256').update(`${getConfig().botToken}|web-session`).digest();
}

function signWebSession(user, ttlSec = WEB_SESSION_TTL_SEC) {
  const data = Buffer.from(JSON.stringify({
    u: {
      id: user.id,
      first_name: String(user.first_name || '').slice(0, 64),
      last_name: String(user.last_name || '').slice(0, 64),
      username: String(user.username || '').slice(0, 64),
      photo_url: String(user.photo_url || '').slice(0, 300),
      language_code: user.language_code || 'ru',
    },
    exp: Math.floor(Date.now() / 1000) + ttlSec,
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', webSessionKey()).update(data).digest('base64url');
  return `${WEB_PREFIX}${data}.${sig}`;
}

function verifyWebSession(token) {
  if (typeof token !== 'string' || !token.startsWith(WEB_PREFIX) || token.length > 2048) return null;
  const [data, sig] = token.slice(WEB_PREFIX.length).split('.');
  if (!data || !sig) return null;
  const expected = Buffer.from(crypto.createHmac('sha256', webSessionKey()).update(data).digest('base64url'));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!payload?.u || !Number.isSafeInteger(payload.u.id) || !(payload.exp > Date.now() / 1000)) return null;
    return { user: payload.u, authDate: payload.exp - WEB_SESSION_TTL_SEC, startParam: null };
  } catch (err) {
    return null;
  }
}

/** initData Mini App ИЛИ веб-сессия браузера. */
function validateAuth(value, botToken, maxAgeSec) {
  if (typeof value === 'string' && value.startsWith(WEB_PREFIX)) return getConfig().browserLogin ? verifyWebSession(value) : null;
  return validateInitData(value, botToken, maxAgeSec);
}

/** Middleware: заполняет req.auth = { user, isAdmin }. Без валидной подписи - 401. */
function authMiddleware(req, res, next) {
  const cfg = getConfig();
  const header = req.get('x-init-data') || (req.get('authorization') || '').replace(/^tma\s+/i, '');
  const result = validateAuth(header, cfg.botToken, cfg.authMaxAgeSec);

  if (result) {
    req.auth = { user: result.user, isAdmin: isAdminId(result.user.id), startParam: result.startParam };
    return next();
  }

  // Режим разработки: вход без Telegram (только если НЕ production и задан WEBAPP_DEV_USER_ID).
  if (cfg.devUserId && !header) {
    req.auth = { user: { id: cfg.devUserId, first_name: 'Dev', username: 'dev', language_code: 'ru' }, isAdmin: isAdminId(cfg.devUserId), startParam: null };
    return next();
  }

  return res.status(401).json({ error: 'unauthorized', message: cfg.browserLogin ? 'Войдите через Telegram.' : 'Откройте приложение из Telegram.' });
}

function requireAdmin(req, res, next) {
  if (!req.auth?.isAdmin) return res.status(403).json({ error: 'forbidden', message: 'Недостаточно прав.' });
  return next();
}

/** Подпись ссылок на скачивание: открываются без заголовков (a href / Telegram downloadFile). */
function downloadSecret() {
  return crypto.createHash('sha256').update(`${getConfig().botToken}|download`).digest();
}

function signDownload(taskId, part, userId, expiresAt) {
  const payload = `${taskId}.${part}.${userId}.${expiresAt}`;
  return crypto.createHmac('sha256', downloadSecret()).update(payload).digest('base64url');
}

function verifyDownload(taskId, part, userId, expiresAt, signature) {
  if (!signature || Number(expiresAt) < Date.now()) return false;
  const expected = Buffer.from(signDownload(taskId, part, userId, expiresAt));
  const given = Buffer.from(String(signature));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

module.exports = { validateInitData, validateAuth, signWebSession, verifyWebSession, authMiddleware, requireAdmin, signDownload, verifyDownload };
