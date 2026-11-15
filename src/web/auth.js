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

/** Middleware: заполняет req.auth = { user, isAdmin }. Без валидной подписи - 401. */
function authMiddleware(req, res, next) {
  const cfg = getConfig();
  const header = req.get('x-init-data') || (req.get('authorization') || '').replace(/^tma\s+/i, '');
  const result = validateInitData(header, cfg.botToken, cfg.authMaxAgeSec);

  if (result) {
    req.auth = { user: result.user, isAdmin: isAdminId(result.user.id), startParam: result.startParam };
    return next();
  }

  // Режим разработки: вход без Telegram (только если НЕ production и задан WEBAPP_DEV_USER_ID).
  if (cfg.devUserId && !header) {
    req.auth = { user: { id: cfg.devUserId, first_name: 'Dev', username: 'dev', language_code: 'ru' }, isAdmin: isAdminId(cfg.devUserId), startParam: null };
    return next();
  }

  return res.status(401).json({ error: 'unauthorized', message: 'Откройте приложение из Telegram.' });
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

module.exports = { validateInitData, authMiddleware, requireAdmin, signDownload, verifyDownload };
