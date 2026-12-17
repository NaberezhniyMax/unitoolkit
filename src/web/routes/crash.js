const express = require('express');
const crypto = require('crypto');
const { getDb } = require('../../utils/db');
const { getBalance, addBalance, touchActivity } = require('../../utils/economyStore');
const { isGameEnabled } = require('../../utils/gameFlags');
const { rateLimit } = require('../rateLimit');
const engine = require('../crash/engine');

// Crash на общем балансе (как слоты и рулетка). Сервер - единственный судья:
//   - точка вылета выбирается при ставке, хранится в БД и до конца раунда клиенту не отдаётся (только SHA-256-обязательство);
//   - «забрать» проверяется по серверным часам в момент получения запроса, клиентский таймер ничего не решает;
//   - авто-вывод (необязательный) и вылет закрываются фоновым сweeper-ом, даже если приложение закрыто;
//   - ставка списывается при старте и возвращается выплатой при успешном выводе (в одной транзакции SQLite).

const MIN_BET = 10;
const MAX_BET = 1_000_000;
const SWEEP_MS = 2000;
const HISTORY = 20;
const GRACE_MS = 15 * 1000; // запас после end_at, чтобы клиент успел увидеть финал

const fail = (res, status, message, code = 'bad_request') => res.status(status).json({ error: code, message });

const rowOf = (id) => getDb().prepare('SELECT * FROM crash_rounds WHERE id = ?').get(String(id));

function publicRound(row, now = Date.now()) {
  const base = {
    id: row.id, bet: row.bet, autoX100: row.auto_x100 || null, startAt: row.start_at, serverNow: now,
    status: row.status, commit: engine.commitment(row.crash_x100, row.salt),
  };
  if (row.status === 'running') return base;
  return { ...base, crashX100: row.crash_x100, salt: row.salt, cashedX100: row.cashed_x100 || null, payout: row.payout, delta: row.payout - row.bet };
}

/** Закрывает раунд, если по серверным часам он уже решён (вылет или авто-вывод). Деньги - только здесь и в cashout. */
function settle(id, now = Date.now()) {
  const db = getDb();
  return db.transaction(() => {
    const row = rowOf(id);
    if (!row || row.status !== 'running') return row;
    const verdict = engine.resolveAt({ crashX100: row.crash_x100, autoX100: row.auto_x100 }, row.start_at, now);
    if (verdict.state === 'running') return row;
    if (verdict.state === 'cashed') {
      const payout = engine.payoutFor(row.bet, verdict.x100);
      addBalance(row.user_id, payout);
      db.prepare("UPDATE crash_rounds SET status = 'cashed', cashed_x100 = ?, payout = ?, finished_at = ? WHERE id = ?").run(verdict.x100, payout, now, id);
    } else {
      db.prepare("UPDATE crash_rounds SET status = 'crashed', payout = 0, finished_at = ? WHERE id = ?").run(now, id);
    }
    return rowOf(id);
  })();
}

function activeRow(userId) {
  const rows = getDb().prepare("SELECT id FROM crash_rounds WHERE user_id = ? AND status = 'running'").all(Number(userId));
  let running = null;
  rows.forEach((r) => { const settled = settle(r.id); if (settled && settled.status === 'running') running = settled; });
  return running;
}

function history() {
  return getDb().prepare("SELECT crash_x100 FROM crash_rounds WHERE status != 'running' ORDER BY finished_at DESC LIMIT ?").all(HISTORY).map((r) => r.crash_x100);
}

function lastFinished(userId) {
  return getDb().prepare("SELECT * FROM crash_rounds WHERE user_id = ? AND status != 'running' ORDER BY finished_at DESC LIMIT 1").get(Number(userId)) || null;
}

function parseAuto(value) {
  if (value === undefined || value === null || value === '') return { auto: null };
  const x = Math.round(Number(value) * 100);
  if (!Number.isFinite(x) || x < 101 || x > engine.MAX_X100) return { error: `Авто-вывод - от 1.01 до ${engine.MAX_X100 / 100}.` };
  return { auto: x };
}

function createCrashRouter() {
  const router = express.Router();
  router.use(rateLimit({ windowMs: 60 * 1000, max: 240, key: (req) => `crash:${req.auth.user.id}`, message: 'Слишком быстро. Подождите немного.' }));
  router.use((req, res, next) => {
    if (!req.auth.isAdmin && !isGameEnabled('crash')) return fail(res, 403, 'Игра временно отключена администратором.', 'disabled');
    touchActivity(req.auth.user.id);
    return next();
  });

  const userId = (req) => req.auth.user.id;
  const payload = (req, extra = {}) => {
    const now = Date.now();
    const running = activeRow(userId(req));
    const last = running ? null : lastFinished(userId(req));
    return {
      balance: getBalance(userId(req)), serverNow: now, minBet: MIN_BET, maxBet: MAX_BET, maxX: engine.MAX_X100 / 100, rate: engine.RATE,
      round: running ? publicRound(running, now) : null,
      last: last && now - last.finished_at < GRACE_MS ? publicRound(last, now) : null,
      history: history(), ...extra,
    };
  };

  router.get('/state', (req, res) => res.json(payload(req)));

  router.post('/start', (req, res) => {
    const id = userId(req);
    const bet = Number(req.body?.bet);
    if (!Number.isInteger(bet) || bet < MIN_BET) return fail(res, 400, `Минимальная ставка - ${MIN_BET}.`);
    if (bet > MAX_BET) return fail(res, 400, `Максимальная ставка - ${MAX_BET}.`);
    const { auto, error } = parseAuto(req.body?.auto);
    if (error) return fail(res, 400, error);
    if (activeRow(id)) return fail(res, 409, 'Раунд уже идёт.', 'active');

    try {
      getDb().transaction(() => {
        if (getBalance(id) < bet) throw Object.assign(new Error('Недостаточно средств на балансе.'), { http: 402 });
        addBalance(id, -bet);
        const crashX100 = engine.crashPointFromUnit(engine.randomUnit());
        const startAt = Date.now() + engine.LAUNCH_DELAY_MS;
        const autoTime = auto && auto < crashX100 ? engine.timeAtX100(auto) : Infinity;
        const endAt = startAt + Math.min(autoTime, engine.timeAtX100(crashX100));
        getDb().prepare('INSERT INTO crash_rounds (id, user_id, bet, crash_x100, salt, auto_x100, start_at, end_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(crypto.randomBytes(9).toString('hex'), id, bet, crashX100, engine.newSalt(), auto, startAt, endAt);
      })();
    } catch (err) {
      if (err.http) return fail(res, err.http, err.message, 'funds');
      throw err;
    }
    return res.json(payload(req));
  });

  router.post('/cashout', (req, res) => {
    const id = userId(req);
    const row = rowOf(req.body?.id);
    if (!row || row.user_id !== Number(id)) return fail(res, 404, 'Раунд не найден.', 'not_found');
    const now = Date.now();

    getDb().transaction(() => {
      let current = settle(row.id, now); // сначала то, что уже решено временем (авто-вывод или вылет)
      if (current.status !== 'running') return;
      const verdict = engine.manualCashAt(current.crash_x100, current.start_at, now);
      if (!verdict.ok && verdict.reason === 'not_started') throw Object.assign(new Error('Раунд ещё не начался.'), { http: 409 });
      if (verdict.ok) {
        const payout = engine.payoutFor(current.bet, verdict.x100);
        addBalance(id, payout);
        getDb().prepare("UPDATE crash_rounds SET status = 'cashed', cashed_x100 = ?, payout = ?, finished_at = ? WHERE id = ?").run(verdict.x100, payout, now, current.id);
      } else {
        getDb().prepare("UPDATE crash_rounds SET status = 'crashed', payout = 0, finished_at = ? WHERE id = ?").run(now, current.id);
      }
    })();
    const done = rowOf(row.id);
    return res.json({ ...payload(req, { round: null }), result: publicRound(done, now) });
  });

  return router;
}

/** Фоновое закрытие раундов, которые закончились, пока приложение было закрыто (авто-вывод и вылет). */
function startCrashSweeper() {
  const timer = setInterval(() => {
    try {
      const due = getDb().prepare("SELECT id FROM crash_rounds WHERE status = 'running' AND end_at <= ?").all(Date.now());
      due.forEach((r) => settle(r.id));
    } catch (err) {
      console.error('crash sweeper error:', err.message);
    }
  }, SWEEP_MS);
  timer.unref?.();
  return timer;
}

module.exports = { createCrashRouter, startCrashSweeper, settle, publicRound };
