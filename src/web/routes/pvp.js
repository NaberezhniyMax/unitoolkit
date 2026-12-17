const express = require('express');
const rooms = require('../pvp/rooms');
const { getConfig } = require('../config');
const { rateLimit } = require('../rateLimit');

// Игры на двоих (крестики-нолики, морской бой): комнаты по ссылке-приглашению и игра с ботом.
// Правила - в web/pvp/*.js, комнаты и таймеры - в web/pvp/rooms.js. Клиент получает изменения долгим опросом.

const fail = (res, status, message, code = 'bad_request') => res.status(status).json({ error: code, message });
const PREFIX = { ttt: 'ttt', bs: 'bs', ck: 'ck' };

function createPvpRouter(getBotUsername) {
  const router = express.Router();
  getConfig();

  router.use(rateLimit({ windowMs: 60 * 1000, max: 240, key: (req) => `pvp:${req.auth.user.id}`, message: 'Слишком быстро. Подождите немного.' }));

  // Шашки можно выключить из админки (раздел «Игры Mini App»).
  router.param('type', (req, res, next, type) => {
    if (type === 'ck' && !req.auth.isAdmin && !require('../../utils/gameFlags').isGameEnabled('checkers')) return fail(res, 403, 'Игра временно отключена администратором.', 'disabled');
    return next();
  });

  const me = (req) => ({ id: req.auth.user.id, name: [req.auth.user.first_name, req.auth.user.last_name].filter(Boolean).join(' ') || req.auth.user.username || 'Игрок' });

  const inviteLink = (room) => {
    const bot = getBotUsername() || 'toolkit_tgbot';
    // По умолчанию - обычная ссылка на бота (?start=...): работает без настройки Mini App в BotFather, бот отвечает кнопкой «Открыть комнату».
    // Прямая ссылка t.me/бот/приложение?startapp=... включается WEBAPP_DIRECT_LINKS=1 (нужно приложение, созданное через /newapp, и WEBAPP_SHORT_NAME).
    if (process.env.WEBAPP_DIRECT_LINKS === '1' && process.env.WEBAPP_SHORT_NAME) return `https://t.me/${bot}/${process.env.WEBAPP_SHORT_NAME}?startapp=${PREFIX[room.type]}_${room.code}`;
    return `https://t.me/${bot}?start=${PREFIX[room.type]}_${room.code}`;
  };

  const payload = (room, userId, extra = {}) => ({ version: room.version, link: inviteLink(room), ...rooms.viewOf(room, userId), ...extra });

  const guarded = (handler) => (req, res) => {
    try {
      return handler(req, res);
    } catch (err) {
      if (err instanceof rooms.RoomError) return fail(res, err.status, err.message, err.code);
      console.error('pvp route error:', err);
      return fail(res, 500, 'Внутренняя ошибка.', 'internal');
    }
  };

  const codeOk = (req) => /^[A-Za-z0-9]{4,8}$/.test(req.params.code || '');
  const typeOk = (req) => rooms.TYPES.includes(req.params.type);

  router.get('/:type/mine', guarded((req, res) => {
    if (!typeOk(req)) return fail(res, 404, 'Игра не найдена.', 'not_found');
    const room = rooms.roomOf(req.auth.user.id);
    return res.json({ room: room && room.type === req.params.type ? { code: room.code, status: room.status } : null });
  }));

  router.post('/:type/rooms', guarded((req, res) => {
    if (!typeOk(req)) return fail(res, 404, 'Игра не найдена.', 'not_found');
    const room = rooms.createRoom(me(req), req.params.type, { bet: req.body?.bet });
    return res.json(payload(room, req.auth.user.id));
  }));

  // Быстрая игра с ботом: комната и старт одним запросом.
  router.post('/:type/solo', guarded((req, res) => {
    if (!typeOk(req)) return fail(res, 404, 'Игра не найдена.', 'not_found');
    const room = rooms.createRoom(me(req), req.params.type, { vsBot: true, skill: req.body?.skill });
    return res.json(payload(room, req.auth.user.id));
  }));

  router.get('/:type/rooms/:code', (req, res) => {
    if (!typeOk(req) || !codeOk(req)) return fail(res, 404, 'Комната не найдена.', 'not_found');
    let cancel = () => {};
    try {
      const room = rooms.getRoom(req.params.code, req.params.type);
      if (!room.seats.some((s) => !s.bot && s.userId === req.auth.user.id)) return fail(res, 403, 'Вы не участник этой комнаты.', 'not_member');
      const since = req.query.since === undefined ? NaN : Number(req.query.since);
      let sent = false;
      cancel = rooms.subscribe(room, req.auth.user.id, since, (data) => {
        if (sent) return;
        sent = true;
        res.json(data.closed ? { closed: true } : { ...data, link: inviteLink(room) });
      });
      req.on('close', () => { if (!sent) { sent = true; cancel(); } });
      return undefined;
    } catch (err) {
      cancel();
      if (err instanceof rooms.RoomError) return fail(res, err.status, err.message, err.code);
      console.error('pvp poll error:', err);
      return fail(res, 500, 'Внутренняя ошибка.', 'internal');
    }
  });

  const roomAction = (fn) => guarded((req, res) => {
    if (!typeOk(req) || !codeOk(req)) return fail(res, 404, 'Комната не найдена.', 'not_found');
    const room = rooms.getRoom(req.params.code, req.params.type);
    fn(room, req);
    return res.json(payload(room, req.auth.user.id));
  });

  router.post('/:type/rooms/:code/join', roomAction((room, req) => rooms.join(room, me(req))));
  router.post('/:type/rooms/:code/rematch', roomAction((room, req) => rooms.rematch(room, req.auth.user.id)));
  router.post('/:type/rooms/:code/action', roomAction((room, req) => {
    const a = req.body || {};
    rooms.act(room, req.auth.user.id, {
      type: String(a.type || ''),
      cell: a.cell,
      x: a.x,
      y: a.y,
      random: a.random === true,
      path: Array.isArray(a.path) ? a.path.slice(0, 24).map(Number) : undefined, // шашки: цепочка клеток хода
      ships: Array.isArray(a.ships) ? a.ships.slice(0, 10) : undefined,
    });
  }));

  router.post('/:type/rooms/:code/leave', guarded((req, res) => {
    if (!typeOk(req) || !codeOk(req)) return fail(res, 404, 'Комната не найдена.', 'not_found');
    rooms.leave(rooms.getRoom(req.params.code, req.params.type), req.auth.user.id);
    return res.json({ ok: true });
  }));

  return router;
}

module.exports = { createPvpRouter };
