const crypto = require('crypto');
const express = require('express');
const { getConfig } = require('./config');
const { signWebSession } = require('./auth');

// Вход из обычного браузера: Telegram Login Widget (https://core.telegram.org/widgets/login).
// Нужно один раз выполнить в @BotFather: /setdomain -> выбрать бота -> указать домен Mini App (без https://).
//   GET /api/auth/config    публично: включён ли вход и username бота для виджета
//   GET /api/auth/telegram  адрес возврата виджета (data-auth-url): проверяет подпись Telegram и перенаправляет
//                           на /app/#wt=<сессия>; при ошибке - на /app/?login=failed
// Сессия живёт 30 дней и подставляется в X-Init-Data как "web.<...>" (см. auth.js).

const FIELDS = ['id', 'first_name', 'last_name', 'username', 'photo_url', 'auth_date'];
const MAX_AGE_SEC = 24 * 60 * 60; // подпись виджета действует сутки: за это время сессия должна быть создана

function verifyWidgetPayload(query, botToken) {
  if (!botToken || !query || typeof query.hash !== 'string' || !/^[0-9a-f]{64}$/i.test(query.hash)) return null;
  const data = {};
  FIELDS.forEach((key) => { if (typeof query[key] === 'string') data[key] = query[key]; });
  if (!/^\d{1,15}$/.test(data.id || '')) return null;
  const checkString = Object.keys(data).sort().map((key) => `${key}=${data[key]}`).join('\n');
  const secret = crypto.createHash('sha256').update(botToken).digest();
  const computed = crypto.createHmac('sha256', secret).update(checkString).digest();
  const given = Buffer.from(query.hash, 'hex');
  if (given.length !== computed.length || !crypto.timingSafeEqual(given, computed)) return null;
  const authDate = Number(data.auth_date);
  if (!Number.isFinite(authDate) || Date.now() / 1000 - authDate > MAX_AGE_SEC) return null;
  return { id: Number(data.id), first_name: data.first_name, last_name: data.last_name, username: data.username, photo_url: data.photo_url };
}

function createBrowserLoginRouter(getBotUsername, limiter) {
  const router = express.Router();
  const guard = limiter ? [limiter] : [];

  router.get('/auth/config', ...guard, (req, res) => {
    const cfg = getConfig();
    res.json({ browserLogin: cfg.browserLogin, bot: cfg.browserLogin ? (getBotUsername() || null) : null });
  });

  router.get('/auth/telegram', ...guard, (req, res) => {
    const cfg = getConfig();
    if (!cfg.browserLogin) return res.redirect(302, '/app/?login=disabled');
    const user = verifyWidgetPayload(req.query, cfg.botToken);
    if (!user) return res.redirect(302, '/app/?login=failed');
    res.setHeader('Cache-Control', 'no-store');
    return res.redirect(302, `/app/#wt=${signWebSession(user)}`);
  });

  return router;
}

module.exports = { createBrowserLoginRouter, verifyWidgetPayload };
