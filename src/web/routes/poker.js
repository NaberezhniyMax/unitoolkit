const express = require('express');
const store = require('../../games/poker/pokerStore');
const manager = require('../../games/poker/tableManager');
const { isGameEnabled } = require('../../utils/gameFlags');
const { getBalance, touchActivity } = require('../../utils/economyStore');
const { rateLimit } = require('../rateLimit');
const { cardToStr } = require('../../games/poker/engine/deck');

// REST покера: лобби, создание стола, вход по коду, история, настройки. Игра идёт по WebSocket (games/poker/wsHandler.js).

const fail = (res, status, message, code = 'bad_request') => res.status(status).json({ error: code, message });

/** Ссылка-приглашение за стол: та же схема, что у остальных игр (обычная ссылка на бота или прямая при WEBAPP_DIRECT_LINKS=1). */
let botUsernameFn = () => null;
function inviteLink(code) {
  const bot = botUsernameFn() || 'toolkit_tgbot';
  if (process.env.WEBAPP_DIRECT_LINKS === '1' && process.env.WEBAPP_SHORT_NAME) return `https://t.me/${bot}/${process.env.WEBAPP_SHORT_NAME}?startapp=poker_${code}`;
  return `https://t.me/${bot}?start=poker_${code}`;
}
const cardsOf = (json) => { try { return JSON.parse(json).map(cardToStr); } catch (err) { return []; } };

function createPokerRouter(getBotUsername) {
  if (getBotUsername) botUsernameFn = getBotUsername;
  const router = express.Router();
  const writeLimit = rateLimit({ windowMs: 60 * 1000, max: 20, key: (req) => `poker:${req.auth.user.id}`, message: 'Слишком часто. Подождите минуту.' });

  router.use((req, res, next) => {
    if (!req.auth.isAdmin && !isGameEnabled('poker')) return fail(res, 403, 'Игра временно отключена администратором.', 'disabled');
    touchActivity(req.auth.user.id);
    return next();
  });

  const userOf = (req) => ({ id: req.auth.user.id, name: req.auth.user.first_name || req.auth.user.username || 'Игрок' });
  const ip = (req) => req.ip;

  router.get('/config', (req, res) => {
    const s = store.getSettings();
    const id = req.auth.user.id;
    res.json({
      balance: getBalance(id),
      levels: s.levels, turnSeconds: s.turnSeconds, defaultTurnSeconds: s.defaultTurnSeconds, maxSeats: s.maxSeats, maxTablesPerUser: s.maxTablesPerUser,
      myTables: manager.tablesOf(id).map((t) => ({ tableId: t.id, code: t.code, mode: t.mode, sb: t.sb, bb: t.bb })),
      notices: store.takeNotices(id), prefs: store.getPrefs(id), stats: store.statsOf(id),
    });
  });

  router.post('/create', writeLimit, async (req, res) => {
    const b = req.body || {};
    try {
      const out = await manager.createTable({
        user: userOf(req), mode: b.mode, sb: Number(b.sb), bb: Number(b.bb), buyin: Number(b.buyin), seats: Number(b.seats) || 6,
        turnSeconds: Number(b.turnSeconds), botCount: b.botCount === undefined ? undefined : Number(b.botCount), botLevel: b.botLevel, ip: ip(req),
      });
      return res.json({ ...out, link: inviteLink(out.code), balance: getBalance(req.auth.user.id) });
    } catch (err) { return handleError(res, err); }
  });

  router.post('/join', writeLimit, async (req, res) => {
    try {
      const out = await manager.joinTable({ user: userOf(req), code: String(req.body?.code || '').slice(0, 10), buyin: Number(req.body?.buyin), ip: ip(req) });
      return res.json({ ...out, balance: getBalance(req.auth.user.id) });
    } catch (err) { return handleError(res, err); }
  });

  /** Информация о столе по коду для экрана «Присоединиться»: блайнды и диапазон buy-in, без закрытых данных. */
  router.get('/table/:code', (req, res) => {
    const t = manager._byCode.get(String(req.params.code || '').toUpperCase());
    if (!t || t.closed) return fail(res, 404, 'Стол не найден или уже закрыт.', 'not_found');
    return res.json({
      tableId: t.id, code: t.code, link: inviteLink(t.code), mode: t.mode, sb: t.sb, bb: t.bb, min: t.level.min, max: t.level.max,
      seatsTotal: t.maxSeats, seatsTaken: t.seats.filter(Boolean).length, joinable: t.mode === 'friends', alreadySeated: t.seats.some((s) => s && s.userId === req.auth.user.id),
    });
  });

  router.get('/stats', (req, res) => res.json(store.statsOf(req.auth.user.id)));

  router.get('/history', (req, res) => {
    const rows = store.historyOf(req.auth.user.id, 20).map((r) => ({
      id: r.id, handNo: r.hand_no, endedAt: r.ended_at, blinds: `${r.sb}/${r.bb}`, mode: r.mode, invested: r.invested, won: r.won, net: r.won - r.invested,
      hole: cardsOf(r.hole), board: cardsOf(r.board),
    }));
    res.json({ hands: rows });
  });

  /** Разбор своей раздачи: чужие карты показываются только тем, кто дошёл до вскрытия. */
  router.get('/hand/:id', (req, res) => {
    const full = store.handFull(String(req.params.id));
    if (!full) return fail(res, 404, 'Раздача не найдена.', 'not_found');
    const me = req.auth.user.id;
    if (!full.players.some((p) => p.user_id === me)) return fail(res, 403, 'Это не ваша раздача.', 'forbidden');
    const result = full.hand.result ? JSON.parse(full.hand.result) : null;
    const shown = new Set(result ? Object.keys(result.hands || {}).map(Number) : []);
    return res.json({
      id: full.hand.id, handNo: full.hand.hand_no, board: cardsOf(full.hand.board), result: result && { showdown: result.showdown, payouts: result.payouts, pots: result.pots.map((p) => ({ amount: p.amount, winners: p.winners })), uncalled: result.uncalled },
      players: full.players.map((p) => ({
        seat: p.seat, you: p.user_id === me, bot: Boolean(p.bot_id), invested: p.invested, won: p.won,
        hole: p.user_id === me || shown.has(p.seat) ? cardsOf(p.hole) : null, actions: JSON.parse(p.actions || '[]'),
        hand: result?.hands?.[p.seat]?.name || null,
      })),
    });
  });

  router.post('/prefs', (req, res) => res.json(store.savePrefs(req.auth.user.id, req.body || {})));

  return router;
}

function handleError(res, err) {
  if (err instanceof manager.PokerError) return fail(res, err.code === 'not_found' ? 404 : 400, err.message, err.code);
  if (err instanceof store.FundsError) return fail(res, 402, err.message, 'funds');
  console.error('poker route error:', err);
  return fail(res, 500, 'Внутренняя ошибка. Попробуйте ещё раз.', 'server_error');
}

/** Админские эндпоинты покера (монтируются в admin.js под requireAdmin). */
function mountAdmin(router, { audit }) {
  router.get('/poker/tables', (req, res) => res.json({ tables: manager.listTables() }));
  router.post('/poker/tables/:id/close', async (req, res) => {
    try { await manager.closeTableByAdmin(String(req.params.id)); audit(req, 'poker.table.close', String(req.params.id), {}); return res.json({ ok: true }); } catch (err) { return handleError(res, err); }
  });
  router.get('/poker/hands/:id', (req, res) => {
    const full = store.handFull(String(req.params.id));
    if (!full) return fail(res, 404, 'Раздача не найдена.', 'not_found');
    return res.json({
      hand: { ...full.hand, deck: cardsOf(full.hand.deck), board: cardsOf(full.hand.board), result: full.hand.result ? JSON.parse(full.hand.result) : null },
      players: full.players.map((p) => ({ ...p, hole: cardsOf(p.hole), actions: JSON.parse(p.actions || '[]') })), ledger: full.ledger,
    });
  });
  router.get('/poker/settings', (req, res) => res.json({ settings: store.getSettings() }));
  router.put('/poker/settings', (req, res) => {
    const out = store.saveSettings(req.body || {});
    if (!out.ok) return fail(res, 400, out.errors.join('; '), 'invalid');
    audit(req, 'poker.settings', 'poker', req.body);
    return res.json(out);
  });
  router.get('/poker/flags', (req, res) => res.json({ flags: store.flags(100) }));
  router.get('/poker/user/:id', (req, res) => {
    const id = Number(req.params.id);
    res.json({ stats: store.statsOf(id), hands: store.historyOf(id, 20), botNetToday: store.botNetToday(id) });
  });
}

module.exports = { createPokerRouter, mountAdmin };
