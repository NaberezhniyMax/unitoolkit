const crypto = require('crypto');
const store = require('./pokerStore');
const { startHand, applyActionMut, legalActions, RuleError, checkInvariant } = require('./engine/hand');
const { buildPots, refundUncalled } = require('./engine/pots');
const { shuffledDeck, cardToStr } = require('./engine/deck');
const { decide, botView, makeRng, humanDelayMs, BOT_NAMES, BOT_STYLES } = require('./bots/botBrain');

// Менеджер столов. Каждый стол - независимый «актор»: все команды (вход, действие, выход, таймер) идут через его очередь и
// выполняются по одной, поэтому два игрока не займут последнее место, а двойное нажатие не пройдёт дважды.
// Транспорт (WebSocket) и Telegram подключаются снаружи через configure(): менеджер не знает ни о сокетах, ни о боте.

class PokerError extends Error { constructor(message, code = 'error') { super(message); this.code = code; } }

const REACTIONS = ['👍', '😂', '😮', '😡', '👏', '🤔'];
const IDLE_CLOSE_MS = 10 * 60 * 1000;
const MAX_MISSED_TURNS = 2;
const NAME_MAX = 24;

const deps = {
  send: () => {}, // (userId, message) -> void
  notify: () => {}, // (userId, text) -> void: сообщение от бота
  isOnline: () => true, // (userId) -> bool: есть ли живой сокет
  logError: (err, extra) => console.error('poker error:', err.message, extra || ''), // подмена: структурированный лог ошибок
  alertAdmins: () => {},
  speed: 1, // множитель задержек (в тестах << 1)
  timers: { set: (fn, ms) => { const h = setTimeout(fn, ms); h.unref?.(); return h; }, clear: (h) => clearTimeout(h) },
};
function configure(patch) { Object.assign(deps, patch); }

const byId = new Map();
const byCode = new Map();
const delay = (ms) => Math.max(0, Math.round(ms * deps.speed));
const nowMs = () => Date.now();

/** Ник и название - недоверенный ввод: убираем управляющие и невидимые символы, ограничиваем длину. Разметка Markdown не применяется нигде (сообщения бота уходят без parse_mode). */
function cleanName(value, fallback = 'Игрок') {
  const v = String(value ?? '').replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  return v || fallback;
}

function makeCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let tries = 0; tries < 50; tries += 1) {
    const code = Array.from({ length: 5 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
    if (!byCode.has(code)) return code;
  }
  throw new PokerError('Не удалось создать код стола.');
}

/* ------------------------------------------------------------ очередь команд стола */

function run(t, fn) {
  const result = t.queue.then(async () => {
    if (t.closed && !fn.allowClosed) throw new PokerError('Стол закрыт.', 'closed');
    return fn();
  });
  t.queue = result.catch(() => {});
  return result;
}

/* ------------------------------------------------------------ вид для клиента (приватность: чужие карты - null) */

function displayStack(t, p) {
  // пока идёт показ run-out/шоудауна, стек не должен выдавать результат раньше времени
  const res = t.hand?.result;
  if (res && !t.shown.result) return p.stack - (res.payouts[p.seat] || 0) - (res.uncalled && res.uncalled.seat === p.seat ? res.uncalled.amount : 0);
  return p.stack;
}

function viewFor(t, userId) {
  const st = t.hand;
  const mySeat = t.seats.findIndex((s) => s && s.userId === userId);
  const inHandMap = new Map(st ? st.players.map((p) => [p.seat, p]) : []);
  const showResult = st && st.done && t.shown.result;

  const seats = t.seats.map((s, i) => {
    if (!s) return null;
    const hp = inHandMap.get(i);
    let hole = [];
    if (hp && !hp.folded) {
      if (i === mySeat) hole = hp.hole.slice();
      else if (t.shown.reveal && st.showdown) hole = hp.hole.slice();
      else hole = [null, null];
    }
    return {
      seat: i, name: s.name, kind: s.kind, me: i === mySeat, host: s.userId === t.hostId, status: s.leaving ? 'leaving' : s.status,
      stack: hp ? displayStack(t, hp) : s.stack, bet: hp ? hp.bet : 0, folded: Boolean(hp?.folded), allIn: Boolean(hp?.allIn), inHand: Boolean(hp),
      hole, connected: s.kind === 'bot' ? true : deps.isOnline(s.userId), style: s.kind === 'bot' ? undefined : undefined,
    };
  });

  // банки: основной и побочные по текущим вложениям
  let pots = [];
  let pot = 0;
  if (st) {
    pot = st.players.reduce((sum, p) => sum + p.total, 0);
    if (!st.done) {
      const rows = st.players.map((p) => ({ seat: p.seat, total: p.total, folded: p.folded }));
      pots = buildPots(rows).map((x) => ({ amount: x.amount, eligible: x.eligible }));
    }
  }

  const me = mySeat >= 0 ? t.seats[mySeat] : null;
  let legal = null;
  if (st && !st.done && me && st.toAct === mySeat && t.turn && !t.presenting) legal = legalActions(st, mySeat);

  const result = showResult ? {
    showdown: st.result.showdown, uncalled: st.result.uncalled, payouts: st.result.payouts,
    pots: st.result.pots.map((p) => ({ amount: p.amount, winners: p.winners })),
    hands: Object.fromEntries(Object.entries(st.result.hands).map(([seat, h]) => [seat, { name: h.name, best: h.best, hole: h.hole }])),
  } : null;

  return {
    tableId: t.id, code: t.code, mode: t.mode, seq: t.seq, serverNow: nowMs(),
    cfg: { sb: t.sb, bb: t.bb, maxSeats: t.maxSeats, turnSeconds: t.turnSeconds, botLevel: t.botLevel, hostId: t.hostId === userId ? 'me' : 'other' },
    handId: st ? st.handId : null, handNo: t.handNo, phase: t.phase,
    street: st ? (t.shown.result ? 'done' : st.street === 'done' ? (t.shown.boardCount >= 5 ? 'river' : st.board.length ? ['preflop', 'flop', 'turn', 'river'][Math.max(0, t.shown.boardCount === 0 ? 0 : t.shown.boardCount - 2)] : 'preflop') : st.street) : null,
    board: st ? st.board.slice(0, t.shown.boardCount) : [],
    pot: st ? (showResult ? 0 : pot) : 0, pots, button: st ? st.button : null, sb: st ? st.sbSeat : null, bb: st ? st.bbSeat : null,
    turn: t.turn && !t.presenting && st && !st.done ? { seat: t.turn.seat, deadline: t.turn.deadline, seq: t.turnSeq } : null,
    seats,
    me: me ? { seat: mySeat, hole: inHandMap.get(mySeat) && !inHandMap.get(mySeat).folded ? inHandMap.get(mySeat).hole.slice() : [], legal, sitOut: me.status === 'sit_out', leaving: Boolean(me.leaving), stack: me.stack } : null,
    result, minBuyin: t.level.min, maxBuyin: t.level.max,
  };
}

function broadcast(t, type, payload = {}) {
  t.seq += 1;
  t.viewers.forEach((userId) => {
    try { deps.send(userId, { t: type, seq: t.seq, ...payload }); } catch (err) { deps.logError(err, { tableId: t.id }); }
  });
}
function pushSnapshot(t) {
  t.seq += 1;
  t.viewers.forEach((userId) => {
    try { deps.send(userId, { t: 'snapshot', ...viewFor(t, userId) }); } catch (err) { deps.logError(err, { tableId: t.id }); }
  });
}

/* ------------------------------------------------------------ создание, вход, выход */

function levelFor(settings, sb, bb) {
  const level = settings.levels.find((l) => l.sb === sb && l.bb === bb);
  if (!level) throw new PokerError('Такого уровня блайндов нет.');
  return level;
}

function userTableCount(userId) { return [...byId.values()].filter((t) => !t.closed && t.seats.some((s) => s && s.userId === userId)).length; }

function newSeatHuman({ seat, user, stack, ip }) {
  return { seat, kind: 'human', userId: user.id, name: cleanName(user.name), stack, status: 'active', buyInTotal: stack, leaving: false, missed: 0, ip: ip || null, lastActionAt: nowMs() };
}

async function createTable({ user, mode = 'bots', sb, bb, buyin, seats = 6, turnSeconds, botCount, botLevel = 'medium', ip }) {
  const settings = store.getSettings();
  if (!['bots', 'friends'].includes(mode)) throw new PokerError('Неизвестный режим стола.');
  const level = levelFor(settings, sb, bb);
  if (!Number.isInteger(seats) || seats < 2 || seats > settings.maxSeats) throw new PokerError(`Мест за столом: от 2 до ${settings.maxSeats}.`);
  if (!Number.isInteger(buyin) || buyin < level.min || buyin > level.max) throw new PokerError(`Buy-in для этого уровня: ${level.min}-${level.max}.`);
  const turn = settings.turnSeconds.includes(turnSeconds) ? turnSeconds : settings.defaultTurnSeconds;
  if (!['easy', 'medium', 'hard'].includes(botLevel)) throw new PokerError('Неизвестный уровень ботов.');
  if (userTableCount(user.id) >= settings.maxTablesPerUser) throw new PokerError(`За один раз можно играть не больше чем за ${settings.maxTablesPerUser} столами.`, 'too_many_tables');
  const bots = mode === 'bots' ? Math.min(seats - 1, Math.max(1, Number.isInteger(botCount) ? botCount : seats - 1)) : Math.min(seats - 2, Math.max(0, Number.isInteger(botCount) ? botCount : 0));

  const t = {
    id: crypto.randomBytes(8).toString('hex'), code: makeCode(), mode, hostId: user.id, sb, bb, level, maxSeats: seats, turnSeconds: turn, botLevel,
    seats: Array(seats).fill(null), hand: null, handNo: 0, button: -1, phase: 'idle', seq: 0, turnSeq: 0, turn: null,
    shown: { boardCount: 0, reveal: false, result: false }, presenting: false, presentQueue: [], queue: Promise.resolve(), timers: {},
    actionIds: [], viewers: new Set(), closed: false, tableStats: { folds: 0, faced: 0 }, lastActivity: nowMs(), createdAt: nowMs(),
    handStartedAt: null, handDeckLogged: false, reactAt: new Map(), rng: makeRng(),
  };

  // buy-in хоста и запись стола - одной транзакцией: при ошибке баланс не меняется
  store.buyIn({ userId: user.id, amount: buyin, tableId: t.id, mode }, () => {
    store.saveTable({ id: t.id, code: t.code, hostId: user.id, mode, sb, bb, seats, turnSeconds: turn, botLevel: mode === 'bots' ? botLevel : (bots ? botLevel : null) });
    const seat = newSeatHuman({ seat: 0, user, stack: buyin, ip });
    t.seats[0] = seat;
    store.saveSeat(t.id, seat);
  });

  const usedNames = new Set();
  for (let i = 0; i < bots; i += 1) {
    let name;
    do { name = BOT_NAMES[crypto.randomInt(BOT_NAMES.length)]; } while (usedNames.has(name) && usedNames.size < BOT_NAMES.length);
    usedNames.add(name);
    const idx = t.seats.findIndex((s) => s === null);
    t.seats[idx] = { seat: idx, kind: 'bot', botId: `bot-${t.id.slice(0, 6)}-${idx}`, name, stack: buyin, status: 'active', buyInTotal: buyin, botStyle: BOT_STYLES[crypto.randomInt(BOT_STYLES.length)], botLevel, missed: 0, leaving: false };
    store.saveSeat(t.id, t.seats[idx]);
  }

  byId.set(t.id, t); byCode.set(t.code, t);
  scheduleNextHand(t, 1200);
  armIdle(t);
  return { tableId: t.id, code: t.code };
}

async function joinTable({ user, code, buyin, ip }) {
  const t = byCode.get(String(code || '').toUpperCase());
  if (!t || t.closed) throw new PokerError('Стол не найден или уже закрыт.', 'not_found');
  return run(t, async () => {
    if (t.seats.some((s) => s && s.userId === user.id)) return { tableId: t.id, rejoined: true }; // уже за столом
    if (t.mode === 'bots') throw new PokerError('Это приватный стол с ботами.', 'private');
    const settings = store.getSettings();
    if (userTableCount(user.id) >= settings.maxTablesPerUser) throw new PokerError(`За один раз можно играть не больше чем за ${settings.maxTablesPerUser} столами.`, 'too_many_tables');
    const idx = t.seats.findIndex((s) => s === null);
    if (idx < 0) {
      const botIdx = t.seats.findIndex((s) => s && s.kind === 'bot' && !(t.hand && !t.hand.done && t.hand.players.some((p) => p.seat === s.seat)));
      if (botIdx < 0) throw new PokerError('За столом нет свободных мест.', 'full');
      // бот уступает место живому игроку (только пока он не в раздаче)
      store.removeSeat(t.id, botIdx);
      t.seats[botIdx] = null;
    }
    const seatNo = t.seats.findIndex((s) => s === null);
    if (!Number.isInteger(buyin) || buyin < t.level.min || buyin > t.level.max) throw new PokerError(`Buy-in для этого стола: ${t.level.min}-${t.level.max}.`);
    const seat = newSeatHuman({ seat: seatNo, user, stack: buyin, ip });
    store.buyIn({ userId: user.id, amount: buyin, tableId: t.id, mode: t.mode }, () => { t.seats[seatNo] = seat; store.saveSeat(t.id, seat); });
    t.lastActivity = nowMs();

    // подозрение на мультиаккаунт: одинаковый IP за одним столом - флаг в админке, не блокировка
    const same = t.seats.filter((s) => s && s.kind === 'human' && s.userId !== user.id && s.ip && s.ip === ip);
    if (same.length) store.flag('same_ip', [user.id, ...same.map((s) => s.userId)], t.id, 'Один IP за одним столом');

    deps.notify(t.hostId, `Игрок ${seat.name} присоединился к вашему столу ${t.code}`);
    pushSnapshot(t);
    scheduleNextHand(t, 1500);
    return { tableId: t.id };
  });
}

/** Подключает игрока (сокет) к столу и возвращает снимок. Нужен и при первом входе, и при переподключении. */
async function attach(userId, tableId) {
  const t = byId.get(tableId);
  if (!t || t.closed) throw new PokerError('Стол не найден или закрыт.', 'not_found');
  return run(t, async () => {
    if (!t.seats.some((s) => s && s.userId === userId)) throw new PokerError('Вы не сидите за этим столом.', 'not_seated');
    t.viewers.add(userId);
    const seat = t.seats.find((s) => s && s.userId === userId);
    seat.missed = 0;
    t.lastActivity = nowMs();
    const snap = viewFor(t, userId);
    pushSnapshotToOthers(t, userId);
    return snap;
  });
}
function pushSnapshotToOthers(t, exceptId) {
  t.seq += 1;
  t.viewers.forEach((id) => { if (id !== exceptId) deps.send(id, { t: 'snapshot', ...viewFor(t, id) }); });
}

function detach(userId, tableId) {
  const t = byId.get(tableId);
  if (t) t.viewers.delete(userId);
}

/** Сокет игрока закрылся: стол остаётся, таймер хода продолжает идти. */
function disconnect(userId) {
  byId.forEach((t) => {
    if (t.viewers.has(userId)) {
      t.viewers.delete(userId);
      if (!t.closed) run(t, async () => { pushSnapshot(t); }).catch(() => {});
    }
  });
}

function tablesOf(userId) { return [...byId.values()].filter((t) => !t.closed && t.seats.some((s) => s && s.userId === userId)); }

async function leave(userId, tableId) {
  const t = byId.get(tableId);
  if (!t) throw new PokerError('Стол не найден.', 'not_found');
  return run(t, async () => {
    const seat = t.seats.find((s) => s && s.userId === userId);
    if (!seat) throw new PokerError('Вы не сидите за этим столом.', 'not_seated');
    const inHand = t.hand && !t.hand.done && t.hand.players.some((p) => p.seat === seat.seat && !p.folded);
    if (inHand) {
      seat.leaving = true; // фишки вернутся после раздачи; сейчас - автофолд
      if (t.hand.toAct === seat.seat && !t.presenting) autoActNow(t, seat.seat, 'fold');
      pushSnapshot(t);
      return { leaving: true };
    }
    const credited = await removeHuman(t, seat);
    return { left: true, credited };
  });
}

async function removeHuman(t, seat) {
  const credited = store.cashOut({ userId: seat.userId, stack: seat.stack, tableId: t.id, mode: t.mode, invested: seat.buyInTotal });
  store.removeSeat(t.id, seat.seat);
  t.seats[seat.seat] = null;
  deps.send(seat.userId, { t: 'left', tableId: t.id, credited });
  t.viewers.delete(seat.userId);
  if (t.hostId === seat.userId) {
    const next = t.seats.find((s) => s && s.kind === 'human');
    if (next) t.hostId = next.userId;
  }
  if (!t.seats.some((s) => s && s.kind === 'human')) closeNow(t, 'empty');
  else pushSnapshot(t);
  return credited;
}

async function rebuy(userId, tableId, amount) {
  const t = byId.get(tableId);
  if (!t) throw new PokerError('Стол не найден.', 'not_found');
  return run(t, async () => {
    const seat = t.seats.find((s) => s && s.userId === userId);
    if (!seat) throw new PokerError('Вы не сидите за этим столом.', 'not_seated');
    const inHand = t.hand && !t.hand.done && t.hand.players.some((p) => p.seat === seat.seat);
    if (inHand) throw new PokerError('Докупить фишки можно между раздачами.', 'in_hand');
    if (!Number.isInteger(amount) || amount <= 0) throw new PokerError('Некорректная сумма.');
    if (seat.stack + amount > t.level.max) throw new PokerError(`Стек не может быть больше ${t.level.max}.`);
    if (seat.stack + amount < t.level.min && seat.stack === 0) throw new PokerError(`Минимальный buy-in - ${t.level.min}.`);
    store.buyIn({ userId, amount, tableId: t.id, mode: t.mode, type: 'rebuy' }, () => { seat.stack += amount; seat.buyInTotal += amount; if (seat.status === 'sit_out' && seat.stack > 0 && seat.brokeOut) { seat.status = 'active'; seat.brokeOut = false; } store.saveSeat(t.id, seat); });
    pushSnapshot(t);
    scheduleNextHand(t, 800);
    return { stack: seat.stack };
  });
}

async function setSitOut(userId, tableId, out) {
  const t = byId.get(tableId);
  if (!t) throw new PokerError('Стол не найден.', 'not_found');
  return run(t, async () => {
    const seat = t.seats.find((s) => s && s.userId === userId);
    if (!seat) throw new PokerError('Вы не сидите за этим столом.', 'not_seated');
    seat.status = out ? 'sit_out' : 'active';
    seat.missed = 0;
    store.saveSeat(t.id, seat);
    pushSnapshot(t);
    if (!out) scheduleNextHand(t, 800);
    return { status: seat.status };
  });
}

async function react(userId, tableId, emoji) {
  const t = byId.get(tableId);
  if (!t || !REACTIONS.includes(emoji)) return;
  const seat = t.seats.find((s) => s && s.userId === userId);
  if (!seat) return;
  const last = t.reactAt.get(userId) || 0;
  if (nowMs() - last < 1500) return; // не чаще раза в 1.5 с
  t.reactAt.set(userId, nowMs());
  broadcast(t, 'react', { seat: seat.seat, emoji });
}

/* ------------------------------------------------------------ раздача */

function scheduleNextHand(t, ms) {
  if (t.closed || t.hand && !t.hand.done || t.timers.next) return;
  t.timers.next = deps.timers.set(() => { t.timers.next = null; run(t, () => maybeStartHand(t)).catch((e) => { if (!(e instanceof PokerError)) deps.logError(e, { tableId: t.id }); }); }, delay(ms));
}

function eligibleSeats(t) { return t.seats.filter((s) => s && s.stack > 0 && s.status === 'active' && !s.leaving); }

async function maybeStartHand(t) {
  if (t.closed || (t.hand && !t.hand.done) || t.presenting) return;
  // боты, оставшиеся без фишек, докупаются за счёт дома (стол с ботами не должен вымирать)
  t.seats.forEach((s) => { if (s && s.kind === 'bot' && s.stack < t.bb * 2) { s.stack = s.buyInTotal; store.saveSeat(t.id, s); } });
  const humans = t.seats.filter((s) => s && s.kind === 'human');
  if (!humans.length) return closeNow(t, 'empty');
  const players = eligibleSeats(t);
  if (players.length < 2) { t.phase = 'idle'; t.turn = null; t.hand = t.hand && t.hand.done ? t.hand : null; pushSnapshot(t); return undefined; }

  const prevButton = t.button;
  const seatNos = players.map((s) => s.seat).sort((a, b) => a - b);
  t.button = seatNos.find((n) => n > prevButton) ?? seatNos[0];
  t.handNo += 1;
  const handId = `${t.id.slice(0, 6)}-${t.handNo}-${crypto.randomBytes(3).toString('hex')}`;
  const deck = shuffledDeck();
  const { state, events } = startHand({
    handId, handNo: t.handNo, players: players.map((s) => ({ seat: s.seat, id: s.kind === 'human' ? String(s.userId) : s.botId, stack: s.stack })),
    button: t.button, blinds: { sb: t.sb, bb: t.bb }, deck,
  });
  t.hand = state;
  t.shown = { boardCount: 0, reveal: false, result: false };
  t.phase = 'playing';
  t.turn = null;
  t.handStartedAt = nowMs();
  // порядок колоды сохраняется для разбора споров (доступ - только админ)
  store.saveHand({ id: handId, tableId: t.id, handNo: t.handNo, button: t.button, board: [], deck, startedAt: t.handStartedAt });
  t.lastActivity = nowMs();
  enqueueEvents(t, events);
  return undefined;
}

/* ------------------------------------------------------------ показ событий с паузами (анимации) */

const EVENT_DELAY = { deal: 1100, street: 800, reveal: 900, showdown: 1800 };

function publicEvent(t, e) {
  const out = { ...e };
  if (e.type === 'showdown') out.hands = Object.fromEntries(Object.entries(e.hands).map(([s, h]) => [s, { name: h.name, best: h.best, hole: h.hole }]));
  if (e.type === 'payout') { out.result = { showdown: e.result.showdown, uncalled: e.result.uncalled, payouts: e.result.payouts, pots: e.result.pots.map((p) => ({ amount: p.amount, winners: p.winners })) }; }
  return out;
}

function enqueueEvents(t, events) {
  t.presentQueue.push(...events);
  if (!t.presenting) drain(t);
}

function drain(t) {
  t.presenting = true;
  const step = () => {
    if (t.closed) return;
    const e = t.presentQueue.shift();
    if (!e) {
      t.presenting = false;
      afterPresent(t);
      return;
    }
    if (e.type === 'street') t.shown.boardCount += e.cards.length;
    if (e.type === 'reveal' || e.type === 'showdown') t.shown.reveal = true;
    if (e.type === 'deal') t.shown.dealt = true;
    if (e.type === 'payout') t.shown.result = true;
    if (e.type === 'turn') { step(); return; } // ходящий определяется после показа
    broadcast(t, e.type === 'action' ? 'action_applied' : e.type, { event: publicEvent(t, e) });
    pushSnapshot(t);
    const wait = e.type === 'street' && !e.runout ? 400 : (EVENT_DELAY[e.type] || 0);
    if (e.type === 'payout') {
      try { finalizeHand(t); } catch (err) { deps.logError(err, { tableId: t.id, handId: t.hand?.handId }); }
    }
    if (wait) t.timers.present = deps.timers.set(() => { t.timers.present = null; step(); }, delay(wait));
    else step();
  };
  step();
}

function afterPresent(t) {
  if (t.closed) return;
  if (t.hand && t.hand.done) { pushSnapshot(t); return; }
  armTurn(t);
}

/* ------------------------------------------------------------ ход: таймер, автоходы, боты */

function clearTurnTimers(t) {
  if (t.timers.turn) { deps.timers.clear(t.timers.turn); t.timers.turn = null; }
  if (t.timers.bot) { deps.timers.clear(t.timers.bot); t.timers.bot = null; }
}

function armTurn(t) {
  clearTurnTimers(t);
  const st = t.hand;
  if (!st || st.done || st.toAct === null) { t.turn = null; return; }
  const seat = t.seats[st.toAct];
  t.turnSeq += 1;
  t.turn = { seat: st.toAct, deadline: nowMs() + t.turnSeconds * 1000 };
  pushSnapshot(t);

  if (!seat) return;
  if (seat.kind === 'bot') {
    const view = botView(st, seat.seat, legalActions(st, seat.seat));
    const decision = decide(view, { level: seat.botLevel || t.botLevel, style: seat.botStyle, table: t.tableStats });
    t.timers.bot = deps.timers.set(() => {
      t.timers.bot = null;
      run(t, () => handleAction(t, seat.seat, decision.action, { fromBot: true })).catch((e) => { if (!(e instanceof PokerError)) deps.logError(e, { tableId: t.id }); autoActNow(t, seat.seat, 'fold'); });
    }, delay(humanDelayMs(view, decision.action)));
    return;
  }
  if (seat.leaving || seat.status === 'sit_out') { t.timers.turn = deps.timers.set(() => { t.timers.turn = null; run(t, async () => autoActNow(t, seat.seat, 'timeout')).catch(() => {}); }, delay(400)); return; }

  t.timers.turn = deps.timers.set(() => {
    t.timers.turn = null;
    run(t, async () => {
      if (!t.hand || t.hand.done || t.hand.toAct !== seat.seat) return;
      seat.missed = (seat.missed || 0) + 1;
      if (seat.missed >= MAX_MISSED_TURNS) { seat.status = 'sit_out'; store.saveSeat(t.id, seat); }
      autoActNow(t, seat.seat, 'timeout');
    }).catch(() => {});
  }, delay(t.turnSeconds * 1000));

  // игрок вне приложения: «Ваш ход» от бота, если включено (не чаще раза за раздачу, не более N в сутки)
  if (!deps.isOnline(seat.userId) && seat.notifyHand !== t.hand.handId) {
    seat.notifyHand = t.hand.handId;
    deps.notifyTurn?.(seat.userId, t);
  }
}

/** Автоход: чек, если можно, иначе фолд. */
function autoActNow(t, seatNo, reason) {
  const st = t.hand;
  if (!st || st.done || st.toAct !== seatNo) return;
  const la = legalActions(st, seatNo);
  const action = la.canCheck ? { type: 'check' } : { type: 'fold' };
  handleAction(t, seatNo, action, { auto: reason }).catch((e) => deps.logError(e, { tableId: t.id }));
}

async function handleAction(t, seatNo, action, meta = {}) {
  const st = t.hand;
  if (!st || st.done) throw new PokerError('Раздача уже окончена.', 'stale');
  if (st.toAct !== seatNo) throw new PokerError('Сейчас не ваш ход.', 'not_your_turn');
  if (t.presenting) throw new PokerError('Подождите, идёт показ карт.', 'busy');
  clearTurnTimers(t);
  let events;
  try {
    events = applyActionMut(st, { seat: seatNo, ...action }).events;
  } catch (err) {
    if (err instanceof RuleError) { armTurn(t); throw new PokerError(err.message, 'illegal'); }
    throw err;
  }
  const inv = checkInvariant(st);
  if (!inv.ok) { deps.alertAdmins?.(`Нарушен инвариант банка: стол ${t.id}, раздача ${st.handId}, было ${inv.before}, стало ${inv.after}`); store.flag('invariant', [], t.id, `${st.handId}: ${inv.before} != ${inv.after}`); deps.logError(new Error('poker_invariant'), { tableId: t.id, handId: st.handId }); }
  // статистика реакций стола для адаптации бота
  if (events.some((e) => e.type === 'action')) {
    const a = events.find((e) => e.type === 'action');
    if (a.action === 'fold') t.tableStats.folds += 1;
    if (a.action === 'fold' || a.action === 'call') t.tableStats.faced += 1;
  }
  t.turn = null;
  t.lastActivity = nowMs();
  enqueueEvents(t, events);
  return { ok: true };
}

/** Действие игрока (WebSocket). Идемпотентность: actionId; защита от устаревших нажатий: handId и seq хода. */
async function action(userId, tableId, msg) {
  const t = byId.get(tableId);
  if (!t) throw new PokerError('Стол не найден.', 'not_found');
  return run(t, async () => {
    const seat = t.seats.find((s) => s && s.userId === userId);
    if (!seat) throw new PokerError('Вы не сидите за этим столом.', 'not_seated');
    if (msg.actionId) {
      if (t.actionIds.includes(msg.actionId)) return { ok: true, duplicate: true };
    }
    if (!t.hand || t.hand.done) throw new PokerError('Раздача уже окончена.', 'stale');
    if (msg.handId !== t.hand.handId) throw new PokerError('Раздача уже сменилась.', 'stale');
    if (msg.seq !== t.turnSeq) throw new PokerError('Ход уже обработан или устарел.', 'stale');
    if (msg.actionId) { t.actionIds.push(msg.actionId); if (t.actionIds.length > 300) t.actionIds.shift(); }
    seat.missed = 0;
    if (seat.status === 'sit_out' && !seat.brokeOut) { seat.status = 'active'; store.saveSeat(t.id, seat); }
    const type = String(msg.type);
    const amount = msg.amount === undefined ? undefined : Number(msg.amount);
    return handleAction(t, seat.seat, { type, amount });
  });
}

/* ------------------------------------------------------------ завершение раздачи */

function finalizeHand(t) {
  const st = t.hand;
  const result = st.result;
  const userBySeat = {};
  st.players.forEach((p) => {
    const s = t.seats[p.seat];
    if (!s) return;
    userBySeat[p.seat] = s.kind === 'human' ? { userId: s.userId } : { botId: s.botId };
    s.stack = p.stack;
  });
  const inv = checkInvariant(st);
  if (!inv.ok) { store.flag('invariant', [], t.id, `${st.handId}: ${inv.before} != ${inv.after}`); deps.alertAdmins?.(`Нарушен инвариант банка: стол ${t.id}, раздача ${st.handId}`); }

  store.finishHand({ handId: st.handId, board: st.board, result: { ...result, hands: Object.fromEntries(Object.entries(result.hands).map(([k, h]) => [k, { score: h.score, name: h.name, best: h.best }])) },
    players: st.players, log: st.log, userBySeat, tableId: t.id, mode: t.mode });

  // chip dumping: заметный односторонний перевод между парой людей за последние раздачи
  if (t.mode === 'friends') {
    const humans = st.players.filter((p) => t.seats[p.seat]?.kind === 'human').map((p) => t.seats[p.seat].userId);
    for (let i = 0; i < humans.length; i += 1) for (let j = i + 1; j < humans.length; j += 1) {
      const tr = store.pairTransfer(t.id, humans[i], humans[j]);
      const limit = Math.max(t.level.min * 3, 1);
      if (Math.abs(tr.a) > limit && tr.a * tr.b < 0 && Math.abs(tr.a + tr.b) < Math.abs(tr.a) * 0.3) store.flag('chip_dumping', [humans[i], humans[j]], t.id, `Перевод ${Math.abs(tr.a)} фишек за последние раздачи`);
    }
  }

  // после раздачи: уходящие получают фишки, обанкротившиеся люди ждут докупки, спящие остаются
  const todo = [];
  t.seats.forEach((s) => {
    if (!s) return;
    if (s.kind === 'human') {
      if (s.leaving) todo.push(s);
      else if (s.stack === 0) { s.status = 'sit_out'; s.brokeOut = true; store.saveSeat(t.id, s); } else store.saveSeat(t.id, s);
    } else store.saveSeat(t.id, s);
  });
  t.phase = 'between';
  t.hand.finishedAt = nowMs();
  // следующая раздача и выход уходящих - в очереди стола, после показа результата
  t.timers.next = deps.timers.set(() => {
    t.timers.next = null;
    run(t, async () => {
      for (const s of todo) if (t.seats[s.seat] === s) await removeHuman(t, s);
      if (!t.closed) await maybeStartHand(t);
    }).catch((e) => { if (!(e instanceof PokerError)) deps.logError(e, { tableId: t.id }); });
  }, delay(3800));
}

/* ------------------------------------------------------------ закрытие, перезапуск, админка */

function stopTimers(t) { Object.keys(t.timers).forEach((k) => { if (t.timers[k]) deps.timers.clear(t.timers[k]); t.timers[k] = null; }); }

/** Закрытие стола: фишки всех людей возвращаются на баланс (при отмене раздачи - стек на начало раздачи). */
function closeNow(t, reason = 'closed', { refund = false } = {}) {
  if (t.closed) return;
  t.closed = true;
  stopTimers(t);
  t.seats.forEach((s) => {
    if (!s || s.kind !== 'human') return;
    try {
      // в БД и в seat.stack лежит стек на начало раздачи (во время раздачи не меняется) - возвращаем именно его
      const credited = store.cashOut({ userId: s.userId, stack: s.stack, tableId: t.id, mode: t.mode, type: refund ? 'refund' : 'cashout', invested: s.buyInTotal });
      deps.send(s.userId, { t: 'table_closed', tableId: t.id, reason, credited });
      if (refund || reason === 'admin') store.addNotice(s.userId, { type: reason === 'restart' ? 'restart' : 'closed', credited, code: t.code });
    } catch (err) { deps.logError(err, { tableId: t.id, userId: s.userId }); }
  });
  store.removeAllSeats(t.id); // места (и ботов) очищаются: БД не хранит призраков закрытых столов
  store.closeTable(t.id);
  byId.delete(t.id); byCode.delete(t.code);
}

async function closeTableByAdmin(tableId) {
  const t = byId.get(tableId);
  if (!t) throw new PokerError('Стол не найден.', 'not_found');
  closeNow(t, 'admin', { refund: true });
  return { ok: true };
}

/** Корректное завершение (SIGTERM): активные раздачи отменяются, ставки возвращаются, стеки уходят на баланс. */
function shutdown() {
  [...byId.values()].forEach((t) => closeNow(t, 'restart', { refund: true }));
}

/** Старт сервера: столы, оставшиеся «открытыми» после аварийной остановки, закрываются с возвратом стеков из БД. */
function recover() {
  let refunded = 0; let tables = 0;
  store.openTables().forEach((row) => {
    tables += 1;
    store.seatsOf(row.id).forEach((s) => {
      if (s.user_id && s.stack > 0) {
        try {
          store.cashOut({ userId: s.user_id, stack: s.stack, tableId: row.id, mode: row.mode, type: 'refund' });
          store.addNotice(s.user_id, { type: 'restart', credited: s.stack, code: row.code });
          refunded += s.stack;
        } catch (err) { deps.logError(err, { tableId: row.id }); }
      }
      store.removeSeat(row.id, s.seat);
    });
    store.closeTable(row.id);
  });
  return { tables, refunded };
}

function armIdle(t) {
  const tick = () => {
    if (t.closed) return;
    const connected = [...t.viewers].length > 0;
    if (!connected && nowMs() - t.lastActivity > IDLE_CLOSE_MS) { closeNow(t, 'idle'); return; }
    t.timers.idle = deps.timers.set(tick, 60 * 1000);
  };
  t.timers.idle = deps.timers.set(tick, 60 * 1000);
}

function listTables() {
  return [...byId.values()].map((t) => ({
    id: t.id, code: t.code, mode: t.mode, hostId: t.hostId, sb: t.sb, bb: t.bb, ageMs: nowMs() - t.createdAt, handNo: t.handNo, phase: t.phase,
    players: t.seats.filter(Boolean).map((s) => ({ seat: s.seat, kind: s.kind, userId: s.userId || null, name: s.name, stack: s.stack, status: s.status })),
  }));
}

function resetForTests() { [...byId.values()].forEach((t) => { t.closed = true; stopTimers(t); }); byId.clear(); byCode.clear(); }

module.exports = {
  configure, createTable, joinTable, attach, detach, disconnect, leave, rebuy, setSitOut, react, action, viewFor, tablesOf,
  closeTableByAdmin, shutdown, recover, listTables, resetForTests, cleanName, PokerError, REACTIONS, _tables: byId, _byCode: byCode, _run: run,
};
