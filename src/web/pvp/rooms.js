const crypto = require('crypto');
const stakes = require('../stakes');
const { peekBalance } = require('../../utils/economyStore');
const ttt = require('./ttt');
const battleship = require('./battleship');
const checkers = require('./checkers');
const { RuleError: EngineRuleError } = require('./common');

/* Комнаты для игр на двоих: крестики-нолики ("ttt"), морской бой ("bs") и шашки ("ck").
   Лобби по коду/ссылке, игра с ботом (морской бой), таймер хода, реванш, переподключение.
   Состояние живёт в памяти процесса. Клиенты получают изменения долгим опросом (как в "Дураке"). */

const ENGINES = { ttt, bs: battleship, ck: checkers };
const TYPES = Object.keys(ENGINES);

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const LOBBY_TTL_MS = 60 * 60 * 1000;
const PLAYING_TTL_MS = 3 * 60 * 60 * 1000;
const POLL_TIMEOUT_MS = 20 * 1000;
const ONLINE_WINDOW_MS = 45 * 1000;
const AFK_LIMIT = 3; // столько ходов подряд по таймеру - и игрок считается ушедшим
const botDelay = { min: 800, max: 1500 };
const BOT_NAME = 'Бот Максим';

class RoomError extends Error {
  constructor(message, status = 400, code = 'bad_request') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const rooms = new Map();
const userRoom = new Map();

const randInt = (min, max) => crypto.randomInt(min, max + 1);
const cryptoRng = () => crypto.randomInt(0, 2 ** 32) / 2 ** 32;

const cleanName = (name) => String(name || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24) || 'Игрок';

function newCode() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[randInt(0, CODE_ALPHABET.length - 1)];
    if (!rooms.has(code)) return code;
  }
  throw new RoomError('Не удалось создать комнату, попробуйте ещё раз.', 503, 'busy');
}

function getRoom(code, type) {
  const room = rooms.get(String(code || '').trim().toUpperCase());
  if (!room || (type && room.type !== type)) throw new RoomError('Комната не найдена или уже закрыта.', 404, 'not_found');
  return room;
}

const seatOf = (room, userId) => room.seats.findIndex((s) => !s.bot && s.userId === userId);
const humans = (room) => room.seats.filter((s) => !s.bot && !s.left);
const engineOf = (room) => ENGINES[room.type];

/* ----------------------------------------------------------- оповещения */

function flush(room) {
  room.waiters.splice(0).forEach((w) => { clearTimeout(w.timer); w.send({ version: room.version, ...viewOf(room, w.userId) }); });
}

function clearTimers(room) {
  clearTimeout(room.turnTimer);
  clearTimeout(room.botTimer);
  room.turnTimer = null;
  room.botTimer = null;
}

function touch(room) {
  room.version += 1;
  room.updated = Date.now();
  schedule(room);
  flush(room);
}

function finishIfOver(room) {
  if (!room.game?.finished || room.status === 'finished') return;
  room.status = 'finished';
  const w = room.game.winner;
  if (w === 0 || w === 1) room.score[w] += 1; else room.score[2] += 1;
  room.rematch = [false, false];
  room.seats.forEach((s, i) => { if (s.bot) room.rematch[i] = true; });
  clearTimers(room);
  settleBets(room);
}

const stakeKey = (room) => `pvp:${room.code}`;

/** Победитель забирает весь банк, при ничьей ставки возвращаются. */
function settleBets(room) {
  if (!room.stakers) return;
  const [a, b] = room.stakers;
  room.stakers = null;
  const w = room.game.winner;
  const pot = room.bet * 2;
  const payouts = w === 0 || w === 1 ? { [(w === 0 ? a : b)]: pot } : { [a]: room.bet, [b]: room.bet };
  stakes.settle(stakeKey(room), payouts);
  room.results = { [a]: (payouts[a] || 0) - room.bet, [b]: (payouts[b] || 0) - room.bet };
}

function applyAndTouch(room, seat, action) {
  engineOf(room).apply(room.game, seat, action);
  finishIfOver(room);
  touch(room);
}

function schedule(room) {
  clearTimers(room);
  if (room.status !== 'playing' || !room.game || room.game.finished) { room.deadline = null; return; }
  const engine = engineOf(room);
  const actors = engine.actors(room.game);
  const seconds = engine.turnSeconds(room.game);
  room.deadline = Date.now() + seconds * 1000;
  const version = room.version;

  // таймер: бездействующего человека подталкиваем автоходом, после нескольких пропусков он проигрывает
  room.turnTimer = setTimeout(() => {
    if (room.version !== version || room.status !== 'playing') return;
    for (const idx of engine.actors(room.game)) {
      const seat = room.seats[idx];
      if (seat.bot) continue;
      seat.afk = (seat.afk || 0) + 1;
      if (seat.afk >= AFK_LIMIT) {
        engine.forfeit(room.game, idx, 'timeout');
        finishIfOver(room);
        touch(room);
        return;
      }
      const move = engine.autoMove(room.game, idx);
      if (!move) continue;
      try { applyAndTouch(room, idx, move); return; } catch (err) { /* ход уже недопустим */ }
    }
  }, seconds * 1000 + 250);
  room.turnTimer.unref?.();

  const botActor = actors.find((idx) => room.seats[idx]?.bot);
  if (botActor !== undefined && engine.botMove) {
    // при расстановке бот давно готов, при бое ходит с "человеческой" задержкой
    room.botTimer = setTimeout(() => {
      if (room.version !== version || room.status !== 'playing') return;
      const move = engine.botMove(room.game, botActor, cryptoRng) || engine.autoMove(room.game, botActor);
      if (!move) return;
      try { applyAndTouch(room, botActor, move); } catch (err) { console.error('pvp bot move error:', err.message); }
    }, randInt(botDelay.min, botDelay.max));
    room.botTimer.unref?.();
  }
}

/* ---------------------------------------------------------------- вид */

function viewOf(room, userId) {
  const mySeat = seatOf(room, userId);
  const now = Date.now();
  const seats = room.seats.map((s, i) => ({
    name: s.name, bot: s.bot, host: i === 0, you: i === mySeat, left: Boolean(s.left),
    online: s.bot || (!s.left && now - (s.lastSeen || 0) < ONLINE_WINDOW_MS),
  }));
  return {
    balance: userId ? peekBalance(userId) : null,
    room: {
      code: room.code, type: room.type, status: room.status, seats, mySeat, isHost: mySeat === 0,
      bet: room.bet || 0, myDelta: room.results && room.results[userId] !== undefined ? room.results[userId] : null,
      vsBot: room.seats.some((s) => s.bot), score: room.score.slice(), rematch: room.rematch.slice(), first: room.first,
    },
    game: room.game ? {
      ...engineOf(room).viewFor(room.game, mySeat),
      deadline: room.deadline, serverTime: now,
    } : null,
  };
}

/* ------------------------------------------------------------ операции */

function leaveCurrent(userId) {
  const code = userRoom.get(userId);
  if (!code) return;
  const room = rooms.get(code);
  if (room) leave(room, userId);
  userRoom.delete(userId);
}

function createRoom(user, type, { vsBot = false, skill = 'hard', bet = 0 } = {}) {
  let stake = 0;
  if (!vsBot) {
    try { stake = stakes.parseBet(bet); } catch (err) { throw new RoomError(err.message, 409, 'bet'); }
  }
  if (!TYPES.includes(type)) throw new RoomError('Неизвестная игра.', 400, 'bad_type');
  if (vsBot && !ENGINES[type].botMove) throw new RoomError('В эту игру с ботом играют в самом приложении.', 400, 'no_bot');
  leaveCurrent(user.id);
  const room = {
    code: newCode(), type, status: 'lobby',
    seats: [{ userId: user.id, name: cleanName(user.name), bot: false, lastSeen: Date.now(), afk: 0 }],
    game: null, version: 1, updated: Date.now(), created: Date.now(), waiters: [], deadline: null, turnTimer: null, botTimer: null,
    score: [0, 0, 0], rematch: [false, false], first: 0, bet: stake, stakers: null, results: null, skill: ['easy', 'medium', 'hard'].includes(skill) ? skill : 'hard',
  };
  rooms.set(room.code, room);
  userRoom.set(user.id, room.code);
  if (vsBot) {
    room.seats.push({ userId: null, name: BOT_NAME, bot: true });
    startGame(room);
  }
  return room;
}

function startGame(room) {
  const engine = engineOf(room);
  room.results = null;
  room.stakers = null;
  if (room.bet > 0 && !room.seats.some((s) => s.bot)) {
    const players = room.seats.map((s) => ({ userId: s.userId, name: s.name }));
    try { stakes.hold(stakeKey(room), players, room.bet); } catch (err) { throw new RoomError(err.message, 409, 'bet'); }
    room.stakers = players.map((p) => p.userId);
  }
  room.game = engine.create(2, cryptoRng, { first: room.first, bots: room.seats.map((s, i) => (s.bot ? i : -1)).filter((i) => i >= 0) });
  if (room.game.skill !== undefined) room.game.skill = room.skill;
  room.status = 'playing';
  room.rematch = [false, false];
  room.seats.forEach((s) => { s.afk = 0; });
  touch(room);
}

function join(room, user) {
  const existing = seatOf(room, user.id);
  if (existing >= 0) { room.seats[existing].lastSeen = Date.now(); return room; }
  if (room.status !== 'lobby' || room.seats.length >= 2) throw new RoomError('В этой комнате уже играют двое.', 409, 'full');
  leaveCurrent(user.id);
  room.seats.push({ userId: user.id, name: cleanName(user.name), bot: false, lastSeen: Date.now(), afk: 0 });
  userRoom.set(user.id, room.code);
  try {
    startGame(room); // двое в комнате - начинаем сразу
  } catch (err) {
    // ставка не прошла (не хватает баланса) - гость не садится
    room.seats.pop();
    userRoom.delete(user.id);
    throw err;
  }
  return room;
}

function dropRoom(room) {
  clearTimers(room);
  stakes.refund(stakeKey(room));
  room.waiters.splice(0).forEach((w) => { clearTimeout(w.timer); w.send({ closed: true }); });
  room.seats.forEach((s) => { if (!s.bot && s.userId && userRoom.get(s.userId) === room.code) userRoom.delete(s.userId); });
  rooms.delete(room.code);
}

function leave(room, userId) {
  const idx = seatOf(room, userId);
  if (idx < 0) return;
  userRoom.delete(userId);
  const seat = room.seats[idx];

  if (room.status === 'playing') {
    // выход посреди партии - сдача: победа достаётся сопернику
    seat.left = true;
    seat.userId = null;
    const engine = engineOf(room);
    engine.forfeit(room.game, idx, 'left');
    finishIfOver(room);
    if (!humans(room).length) { dropRoom(room); return; }
    touch(room);
    return;
  }

  if (room.status === 'finished') {
    seat.left = true;
    seat.userId = null;
    if (!humans(room).length) { dropRoom(room); return; }
    touch(room);
    return;
  }

  // лобби
  room.seats.splice(idx, 1);
  if (!humans(room).length) { dropRoom(room); return; }
  touch(room);
}

function rematch(room, userId) {
  const idx = seatOf(room, userId);
  if (idx < 0) throw new RoomError('Вы не участник этой комнаты.', 403, 'not_member');
  if (room.status !== 'finished') throw new RoomError('Текущая партия ещё не окончена.', 409, 'in_progress');
  if (room.seats.some((s) => s.left)) throw new RoomError('Соперник покинул комнату.', 409, 'opponent_left');
  room.rematch[idx] = true;
  if (room.rematch[0] && room.rematch[1]) {
    room.first = 1 - room.first; // очерёдность первого хода меняется
    try {
      startGame(room);
    } catch (err) {
      room.first = 1 - room.first;
      room.rematch = [false, false];
      touch(room);
      throw err;
    }
    return;
  }
  touch(room);
}

function act(room, userId, action) {
  const idx = seatOf(room, userId);
  if (idx < 0) throw new RoomError('Вы не участник этой комнаты.', 403, 'not_member');
  if (room.status !== 'playing') throw new RoomError('Партия не идёт.', 409, 'not_playing');
  room.seats[idx].lastSeen = Date.now();
  room.seats[idx].afk = 0;
  try {
    applyAndTouch(room, idx, action);
  } catch (err) {
    if (err instanceof EngineRuleError) throw new RoomError(err.message, 422, 'rule');
    throw err;
  }
}

function subscribe(room, userId, since, send) {
  const idx = seatOf(room, userId);
  if (idx >= 0) room.seats[idx].lastSeen = Date.now();
  if (!Number.isFinite(since) || room.version > since) {
    send({ version: room.version, ...viewOf(room, userId) });
    return () => {};
  }
  const waiter = { userId, send };
  waiter.timer = setTimeout(() => {
    const at = room.waiters.indexOf(waiter);
    if (at >= 0) room.waiters.splice(at, 1);
    send({ version: room.version, ...viewOf(room, userId) });
  }, POLL_TIMEOUT_MS);
  room.waiters.push(waiter);
  return () => {
    clearTimeout(waiter.timer);
    const at = room.waiters.indexOf(waiter);
    if (at >= 0) room.waiters.splice(at, 1);
  };
}

function roomOf(userId) {
  const code = userRoom.get(userId);
  return (code && rooms.get(code)) || null;
}

const sweeper = setInterval(() => {
  const now = Date.now();
  rooms.forEach((room) => {
    const ttl = room.status === 'lobby' ? LOBBY_TTL_MS : PLAYING_TTL_MS;
    if (now - room.updated > ttl) dropRoom(room);
  });
}, 5 * 60 * 1000);
sweeper.unref?.();

module.exports = {
  RoomError, TYPES, createRoom, getRoom, join, leave, rematch, act, subscribe, viewOf, roomOf, dropRoom,
  _rooms: rooms, _setBotDelay: (min, max) => { botDelay.min = min; botDelay.max = max; },
};
