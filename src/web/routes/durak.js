const express = require('express');
const rooms = require('../durak/rooms');
const { getConfig } = require('../config');
const { rateLimit } = require('../rateLimit');

// Дурак с друзьями: комнаты, приглашение по ссылке, боты. Правила - в web/durak/engine.js,
// комнаты и таймеры - в web/durak/rooms.js. Изменения клиент получает долгим опросом GET /rooms/:code?since=<версия>.

const fail = (res, status, message, code = 'bad_request') => res.status(status).json({ error: code, message });

function createDurakRouter(getBotUsername) {
  const router = express.Router();
  const cfg = getConfig();

  router.use(rateLimit({ windowMs: 60 * 1000, max: 240, key: (req) => `durak:${req.auth.user.id}`, message: 'Слишком быстро. Подождите немного.' }));

  const me = (req) => ({ id: req.auth.user.id, name: [req.auth.user.first_name, req.auth.user.last_name].filter(Boolean).join(' ') || req.auth.user.username || 'Игрок' });

  /** Ссылка-приглашение: открывает Mini App сразу в комнате (startapp=durak_КОД). */
  const inviteLink = (code) => {
    const bot = getBotUsername() || 'toolkit_tgbot';
    // По умолчанию - обычная ссылка на бота (?start=...): работает без настройки Mini App в BotFather, бот отвечает кнопкой «Открыть комнату».
    // Прямая ссылка t.me/бот/приложение?startapp=... включается WEBAPP_DIRECT_LINKS=1 (нужно приложение, созданное через /newapp, и WEBAPP_SHORT_NAME).
    if (process.env.WEBAPP_DIRECT_LINKS === '1' && process.env.WEBAPP_SHORT_NAME) return `https://t.me/${bot}/${process.env.WEBAPP_SHORT_NAME}?startapp=durak_${code}`;
    return `https://t.me/${bot}?start=durak_${code}`;
  };

  const payload = (room, userId, extra = {}) => ({ version: room.version, link: inviteLink(room.code), ...rooms.viewOf(room, userId), ...extra });

  const guarded = (handler) => (req, res) => {
    try {
      return handler(req, res);
    } catch (err) {
      if (err instanceof rooms.RoomError) return fail(res, err.status, err.message, err.code);
      console.error('durak route error:', err);
      return fail(res, 500, 'Внутренняя ошибка.', 'internal');
    }
  };

  const codeOk = (req) => /^[A-Za-z0-9]{4,8}$/.test(req.params.code || '');

  router.get('/mine', guarded((req, res) => {
    const room = rooms.roomOf(req.auth.user.id);
    return res.json({ room: room ? { code: room.code, status: room.status } : null });
  }));

  router.post('/rooms', guarded((req, res) => {
    const room = rooms.createRoom(me(req), { max: req.body?.max, turnSec: req.body?.turnSec, bet: req.body?.bet });
    return res.json(payload(room, req.auth.user.id));
  }));

  // Быстрая игра: комната, боты и старт одним запросом.
  router.post('/solo', guarded((req, res) => {
    const bots = Math.min(3, Math.max(1, Number(req.body?.bots) || 1));
    const room = rooms.createRoom(me(req), { max: bots + 1, turnSec: req.body?.turnSec });
    for (let i = 0; i < bots; i += 1) rooms.addBot(room, req.auth.user.id);
    rooms.start(room, req.auth.user.id);
    return res.json(payload(room, req.auth.user.id));
  }));

  router.get('/rooms/:code', (req, res) => {
    if (!codeOk(req)) return fail(res, 404, 'Комната не найдена.', 'not_found');
    let cancel = () => {};
    try {
      const room = rooms.getRoom(req.params.code);
      if (!room.seats.some((s) => s.userId === req.auth.user.id)) return fail(res, 403, 'Вы не участник этой комнаты.', 'not_member');
      const since = req.query.since === undefined ? NaN : Number(req.query.since);
      let sent = false;
      cancel = rooms.subscribe(room, req.auth.user.id, since, (data) => {
        if (sent) return;
        sent = true;
        res.json(data.closed ? { closed: true } : { ...data, link: inviteLink(room.code) });
      });
      req.on('close', () => { if (!sent) { sent = true; cancel(); } });
      return undefined;
    } catch (err) {
      cancel();
      if (err instanceof rooms.RoomError) return fail(res, err.status, err.message, err.code);
      console.error('durak poll error:', err);
      return fail(res, 500, 'Внутренняя ошибка.', 'internal');
    }
  });

  router.post('/rooms/:code/join', guarded((req, res) => {
    if (!codeOk(req)) return fail(res, 404, 'Комната не найдена.', 'not_found');
    const room = rooms.join(rooms.getRoom(req.params.code), me(req));
    return res.json(payload(room, req.auth.user.id));
  }));

  router.post('/rooms/:code/leave', guarded((req, res) => {
    if (!codeOk(req)) return fail(res, 404, 'Комната не найдена.', 'not_found');
    rooms.leave(rooms.getRoom(req.params.code), req.auth.user.id);
    return res.json({ ok: true });
  }));

  const hostAction = (fn) => guarded((req, res) => {
    if (!codeOk(req)) return fail(res, 404, 'Комната не найдена.', 'not_found');
    const room = rooms.getRoom(req.params.code);
    fn(room, req);
    return res.json(payload(room, req.auth.user.id));
  });

  router.post('/rooms/:code/bot', hostAction((room, req) => rooms.addBot(room, req.auth.user.id)));
  router.post('/rooms/:code/kick', hostAction((room, req) => rooms.kick(room, req.auth.user.id, req.body?.seat)));
  router.post('/rooms/:code/settings', hostAction((room, req) => rooms.configure(room, req.auth.user.id, { max: req.body?.max, turnSec: req.body?.turnSec, bet: req.body?.bet })));
  router.post('/rooms/:code/start', hostAction((room, req) => rooms.start(room, req.auth.user.id)));
  router.post('/rooms/:code/rematch', hostAction((room, req) => rooms.rematch(room, req.auth.user.id)));
  router.post('/rooms/:code/action', hostAction((room, req) => {
    const a = req.body || {};
    rooms.act(room, req.auth.user.id, { type: String(a.type || ''), card: typeof a.card === 'string' ? a.card.slice(0, 6) : undefined, target: a.target });
  }));

  return router;
}

module.exports = { createDurakRouter };
