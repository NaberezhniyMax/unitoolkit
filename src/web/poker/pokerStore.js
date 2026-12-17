const { getDb } = require('../../utils/db');
const economy = require('../../utils/economyStore');

// Работа покера с SQLite. Деньги двигаются только через economyStore внутри транзакции SQLite и всегда оставляют запись в poker_ledger.
// Переменные в памяти - не источник истины для балансов: стек за столом хранится в poker_seats на момент начала раздачи,
// поэтому после сбоя сервера возвращается ровно он (ставки незавершённой раздачи возвращаются игрокам).

const SCHEMA_VERSION = 1;
const DEFAULT_SETTINGS = {
  levels: [
    { sb: 5, bb: 10, min: 100, max: 1000 },
    { sb: 10, bb: 20, min: 200, max: 2000 },
    { sb: 25, bb: 50, min: 500, max: 5000 },
    { sb: 50, bb: 100, min: 1000, max: 10000 },
    { sb: 100, bb: 200, min: 2000, max: 20000 },
  ],
  turnSeconds: [20, 30, 45, 60],
  defaultTurnSeconds: 30,
  maxSeats: 6,
  maxTablesPerUser: 2,
  botDailyWinLimit: 20000, // сколько чистого выигрыша у ботов за сутки превращается в валюту (источник эмиссии ограничен)
  turnNotificationsPerDay: 5,
};

const now = () => Date.now();
const db = () => getDb();

function init() {
  db().prepare("INSERT OR IGNORE INTO poker_meta (key, value) VALUES ('schema_version', ?)").run(String(SCHEMA_VERSION));
}

/* ------------------------------------------------------------ настройки (редактируются в админке без перезапуска) */

function getSettings() {
  const rows = db().prepare("SELECT key, value FROM poker_settings WHERE key NOT LIKE 'notice:%' AND key NOT LIKE 'pref:%' AND key NOT LIKE 'tn:%'").all();
  const out = { ...DEFAULT_SETTINGS };
  rows.forEach((r) => { try { out[r.key] = JSON.parse(r.value); } catch (err) { /* битое значение - остаётся по умолчанию */ } });
  return out;
}

/** Проверка и сохранение настроек; неизвестные ключи и неверные значения отклоняются. */
function saveSettings(patch) {
  const errors = [];
  const clean = {};
  const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  Object.entries(patch || {}).forEach(([key, value]) => {
    if (key === 'levels') {
      const ok = Array.isArray(value) && value.length >= 1 && value.length <= 12
        && value.every((l) => int(l.sb, 1, 1e6) && int(l.bb, l.sb, 2e6) && int(l.min, l.bb * 10, 1e9) && int(l.max, l.min, 1e9));
      if (ok) clean.levels = value.map((l) => ({ sb: l.sb, bb: l.bb, min: l.min, max: l.max })); else errors.push('levels: нужен список уровней {sb, bb, min, max}, где min не меньше 10 BB');
    } else if (key === 'turnSeconds') {
      if (Array.isArray(value) && value.length && value.every((v) => int(v, 5, 300))) clean.turnSeconds = [...new Set(value)].sort((a, b) => a - b); else errors.push('turnSeconds: список чисел 5-300');
    } else if (['defaultTurnSeconds', 'maxTablesPerUser', 'botDailyWinLimit', 'turnNotificationsPerDay'].includes(key)) {
      const [min, max] = { defaultTurnSeconds: [5, 300], maxTablesPerUser: [1, 10], botDailyWinLimit: [0, 1e9], turnNotificationsPerDay: [0, 50] }[key];
      if (int(value, min, max)) clean[key] = value; else errors.push(`${key}: целое ${min}-${max}`);
    } else if (key === 'maxSeats') {
      if (int(value, 2, 6)) clean.maxSeats = value; else errors.push('maxSeats: 2-6 (девять мест - этап 5)');
    } else errors.push(`неизвестная настройка ${key}`);
  });
  if (errors.length) return { ok: false, errors };
  const stmt = db().prepare('INSERT INTO poker_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  db().transaction(() => Object.entries(clean).forEach(([k, v]) => stmt.run(k, JSON.stringify(v))))();
  return { ok: true, settings: getSettings() };
}

/* ------------------------------------------------------------ деньги: buy-in, cash-out, ledger */

function ledger({ userId, type, amount, tableId = null, handId = null, mode = null, before = null, after = null }) {
  db().prepare('INSERT INTO poker_ledger (user_id, type, amount, table_id, hand_id, mode, balance_before, balance_after, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(Number(userId), type, amount, tableId, handId, mode, before, after, now());
}

class FundsError extends Error {}

/** Списывает buy-in/rebuy с баланса и пишет ledger. fn (необязательно) выполняется в той же транзакции: при её ошибке всё откатывается. */
function buyIn({ userId, amount, tableId, mode, type = 'buyin' }, fn) {
  return db().transaction(() => {
    const before = economy.getBalance(userId);
    if (!Number.isInteger(amount) || amount <= 0) throw new FundsError('Некорректная сумма.');
    if (before < amount) throw new FundsError('Недостаточно средств на балансе.');
    economy.addBalance(userId, -amount);
    const after = economy.getBalance(userId);
    ledger({ userId, type, amount: -amount, tableId, mode, before, after });
    if (fn) fn();
    return after;
  })();
}

/** Сколько чистого выигрыша у ботов игрок уже получил за последние 24 часа (cashout минус buyin по режиму bots). */
function botNetToday(userId) {
  const since = now() - 24 * 60 * 60 * 1000;
  const r = db().prepare("SELECT COALESCE(SUM(CASE WHEN type IN ('cashout','refund') THEN amount ELSE 0 END), 0) AS got, COALESCE(SUM(CASE WHEN type IN ('buyin','rebuy') THEN -amount ELSE 0 END), 0) AS paid FROM poker_ledger WHERE user_id = ? AND mode = 'bots' AND ts >= ?").get(Number(userId), since);
  return r.got - r.paid;
}

/**
 * Возвращает фишки со стола на баланс. Для столов с ботами выигрыш сверх суточного лимита не превращается в валюту
 * (допущение п. 17.2 ТЗ: эмиссия против ботов ограничена настройкой botDailyWinLimit).
 * @returns {number} фактически зачисленная сумма
 */
function cashOut({ userId, stack, tableId, mode, type = 'cashout', invested = 0 }) {
  if (stack <= 0) return 0;
  return db().transaction(() => {
    let credit = stack;
    if (mode === 'bots' && type === 'cashout') {
      const net = stack - invested;
      if (net > 0) {
        const room = Math.max(0, getSettings().botDailyWinLimit - Math.max(0, botNetToday(userId)));
        credit = stack - Math.max(0, net - room);
      }
    }
    const before = economy.getBalance(userId);
    economy.addBalance(userId, credit);
    ledger({ userId, type, amount: credit, tableId, mode, before, after: before + credit });
    return credit;
  })();
}

/* ------------------------------------------------------------ столы и места */

function saveTable(t) {
  db().prepare(`INSERT INTO poker_tables (id, code, host_id, mode, sb, bb, seats, turn_seconds, bot_level, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?) ON CONFLICT(id) DO NOTHING`)
    .run(t.id, t.code, t.hostId, t.mode, t.sb, t.bb, t.seats, t.turnSeconds, t.botLevel || null, now());
}
function closeTable(id) { db().prepare("UPDATE poker_tables SET status = 'closed', closed_at = ? WHERE id = ? AND status != 'closed'").run(now(), id); }
function openTables() { return db().prepare("SELECT * FROM poker_tables WHERE status = 'open'").all(); }

function saveSeat(tableId, s) {
  db().prepare(`INSERT INTO poker_seats (table_id, seat, user_id, bot_id, name, stack, status, joined_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(table_id, seat) DO UPDATE SET user_id = excluded.user_id, bot_id = excluded.bot_id, name = excluded.name, stack = excluded.stack, status = excluded.status`)
    .run(tableId, s.seat, s.userId ?? null, s.botId ?? null, s.name, Math.max(0, Math.floor(s.stack)), s.status || 'active', now());
}
function removeAllSeats(tableId) { db().prepare('DELETE FROM poker_seats WHERE table_id = ?').run(tableId); }
function removeSeat(tableId, seat) { db().prepare('DELETE FROM poker_seats WHERE table_id = ? AND seat = ?').run(tableId, seat); }
function seatsOf(tableId) { return db().prepare('SELECT * FROM poker_seats WHERE table_id = ? ORDER BY seat').all(tableId); }
function activeTablesOfUser(userId) { return db().prepare("SELECT DISTINCT s.table_id AS id FROM poker_seats s JOIN poker_tables t ON t.id = s.table_id WHERE s.user_id = ? AND t.status = 'open'").all(Number(userId)).map((r) => r.id); }

/* ------------------------------------------------------------ раздачи, статистика */

function saveHand({ id, tableId, handNo, button, board, deck, startedAt }) {
  db().prepare('INSERT INTO poker_hands (id, table_id, hand_no, button, board, deck, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, tableId, handNo, button, JSON.stringify(board || []), JSON.stringify(deck), startedAt);
}

/** Итоги раздачи: результат, игроки (карты, вложено, выиграно, действия) и обновление статистики людей. */
function finishHand({ handId, board, result, players, log, userBySeat, tableId, mode }) {
  db().transaction(() => {
    db().prepare('UPDATE poker_hands SET board = ?, result = ?, ended_at = ? WHERE id = ?').run(JSON.stringify(board), JSON.stringify(result), now(), handId);
    players.forEach((p) => {
      const won = (result.payouts[p.seat] || 0) + (result.uncalled && result.uncalled.seat === p.seat ? result.uncalled.amount : 0);
      const u = userBySeat[p.seat];
      db().prepare('INSERT INTO poker_hand_players (hand_id, seat, user_id, bot_id, hole, invested, won, actions) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(handId, p.seat, u?.userId ?? null, u?.botId ?? null, JSON.stringify(p.hole), p.total, won, JSON.stringify(log.filter((l) => l.seat === p.seat)));
      if (u?.userId) {
        const net = won - p.total;
        const best = result.hands[p.seat];
        const cur = db().prepare('SELECT * FROM poker_stats WHERE user_id = ?').get(u.userId);
        const isBest = best && best.score > (cur?.best_score || 0);
        db().prepare(`INSERT INTO poker_stats (user_id, hands, wins, net, max_pot, best_hand, best_score, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_id) DO UPDATE SET hands = hands + 1, wins = wins + excluded.wins, net = net + excluded.net,
            max_pot = MAX(max_pot, excluded.max_pot), best_hand = CASE WHEN excluded.best_score > best_score THEN excluded.best_hand ELSE best_hand END,
            best_score = MAX(best_score, excluded.best_score), updated_at = excluded.updated_at`)
          .run(u.userId, net > 0 ? 1 : 0, net, net > 0 ? won : 0, isBest ? best.name : null, isBest ? best.score : 0, now());
        if (won > 0) ledger({ userId: u.userId, type: 'payout', amount: won, tableId, handId, mode });
      }
    });
  })();
}

const statsOf = (userId) => db().prepare('SELECT * FROM poker_stats WHERE user_id = ?').get(Number(userId)) || { user_id: userId, hands: 0, wins: 0, net: 0, max_pot: 0, best_hand: null };

function historyOf(userId, limit = 20) {
  return db().prepare(`SELECT h.id, h.hand_no, h.table_id, h.board, h.ended_at, p.hole, p.invested, p.won, t.sb, t.bb, t.mode
    FROM poker_hand_players p JOIN poker_hands h ON h.id = p.hand_id JOIN poker_tables t ON t.id = h.table_id
    WHERE p.user_id = ? AND h.ended_at IS NOT NULL ORDER BY h.ended_at DESC LIMIT ?`).all(Number(userId), limit);
}

function handFull(handId) {
  const hand = db().prepare('SELECT * FROM poker_hands WHERE id = ?').get(handId);
  if (!hand) return null;
  return {
    hand, players: db().prepare('SELECT * FROM poker_hand_players WHERE hand_id = ? ORDER BY seat').all(handId),
    ledger: db().prepare('SELECT * FROM poker_ledger WHERE hand_id = ? OR (table_id = ? AND hand_id IS NULL AND ts BETWEEN ? AND ?) ORDER BY ts').all(handId, hand.table_id, hand.started_at - 1000, (hand.ended_at || now()) + 1000),
  };
}

function purgeOldHands(days = 30) {
  const cutoff = now() - days * 86400000;
  return db().transaction(() => {
    const ids = db().prepare('SELECT id FROM poker_hands WHERE ended_at IS NOT NULL AND ended_at < ?').all(cutoff).map((r) => r.id);
    ids.forEach((id) => { db().prepare('DELETE FROM poker_hand_players WHERE hand_id = ?').run(id); db().prepare('DELETE FROM poker_hands WHERE id = ?').run(id); });
    return ids.length; // агрегаты poker_stats и ledger остаются
  })();
}

/* ------------------------------------------------------------ уведомления игроку при следующем входе (например, возврат стека после перезапуска) */

function addNotice(userId, notice) {
  const key = `notice:${Number(userId)}`;
  const row = db().prepare('SELECT value FROM poker_settings WHERE key = ?').get(key);
  const list = row ? JSON.parse(row.value) : [];
  list.push({ ...notice, ts: now() });
  db().prepare('INSERT INTO poker_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(list.slice(-10)));
}
function takeNotices(userId) {
  const key = `notice:${Number(userId)}`;
  const row = db().prepare('SELECT value FROM poker_settings WHERE key = ?').get(key);
  if (!row) return [];
  db().prepare('DELETE FROM poker_settings WHERE key = ?').run(key);
  return JSON.parse(row.value);
}

/* ------------------------------------------------------------ личные настройки и лимит уведомлений о ходе */

function getPrefs(userId) {
  const row = db().prepare('SELECT value FROM poker_settings WHERE key = ?').get(`pref:${Number(userId)}`);
  return { notifyTurn: false, ...(row ? JSON.parse(row.value) : {}) };
}
function savePrefs(userId, patch) {
  const next = { ...getPrefs(userId), ...(typeof patch.notifyTurn === 'boolean' ? { notifyTurn: patch.notifyTurn } : {}) };
  db().prepare('INSERT INTO poker_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`pref:${Number(userId)}`, JSON.stringify(next));
  return next;
}
/** Учитывает отправку «Ваш ход»: true - можно отправлять (не больше limit в сутки). */
function countTurnNotice(userId, limit) {
  const day = new Date().toISOString().slice(0, 10);
  const key = `tn:${Number(userId)}`;
  const row = db().prepare('SELECT value FROM poker_settings WHERE key = ?').get(key);
  const cur = row ? JSON.parse(row.value) : { day, n: 0 };
  if (cur.day !== day) { cur.day = day; cur.n = 0; }
  if (cur.n >= limit) return false;
  cur.n += 1;
  db().prepare('INSERT INTO poker_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(cur));
  return true;
}

/* ------------------------------------------------------------ флаги подозрительной активности */

function flag(kind, users, tableId, detail) {
  db().prepare('INSERT INTO poker_flags (kind, users, table_id, detail, ts) VALUES (?, ?, ?, ?, ?)').run(kind, JSON.stringify(users), tableId, detail || null, now());
}
const flags = (limit = 100) => db().prepare('SELECT * FROM poker_flags ORDER BY ts DESC LIMIT ?').all(limit).map((f) => ({ ...f, users: JSON.parse(f.users) }));

/** Чистый перевод фишек между парой игроков за последние раздачи (для эвристики chip dumping). */
function pairTransfer(tableId, a, b, lastHands = 20) {
  const rows = db().prepare(`SELECT hp.user_id, hp.won - hp.invested AS net FROM poker_hand_players hp
    JOIN poker_hands h ON h.id = hp.hand_id WHERE h.table_id = ? AND hp.user_id IN (?, ?)
    AND h.hand_no > (SELECT COALESCE(MAX(hand_no), 0) - ? FROM poker_hands WHERE table_id = ?)`).all(tableId, a, b, lastHands, tableId);
  const total = (u) => rows.filter((r) => r.user_id === u).reduce((s, r) => s + r.net, 0);
  return { a: total(a), b: total(b) };
}

module.exports = {
  init, getPrefs, savePrefs, countTurnNotice, addNotice, takeNotices, getSettings, saveSettings, DEFAULT_SETTINGS, buyIn, cashOut, ledger, FundsError, botNetToday,
  saveTable, closeTable, openTables, saveSeat, removeSeat, removeAllSeats, seatsOf, activeTablesOfUser,
  saveHand, finishHand, statsOf, historyOf, handFull, purgeOldHands, flag, flags, pairTransfer,
};
