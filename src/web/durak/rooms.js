const crypto = require('crypto');
const engine = require('./engine');
const stakes = require('../stakes');
const { peekBalance } = require('../../utils/economyStore');

/* Комнаты "Дурака": лобби по ссылке-приглашению, боты, таймер хода, переподключение.
   Состояние живёт в памяти процесса: перезапуск бота завершает активные партии (комнаты недолговечны).
   Клиенты получают изменения долгим опросом (long polling) - работает за любым прокси без WebSocket. */

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // без похожих символов (0/O, 1/I)
const CODE_LENGTH = 6;
const LOBBY_TTL_MS = 60 * 60 * 1000;
const PLAYING_TTL_MS = 3 * 60 * 60 * 1000;
const POLL_TIMEOUT_MS = 20 * 1000;
const ONLINE_WINDOW_MS = 45 * 1000;
const TURN_SECONDS = [30, 60, 90];
const botDelay = { min: 700, max: 1400 }; // мс; в тестах уменьшается
const BOT_NAMES = ['Бот Максим', 'Бот Ахмедик', 'Бот Блоха', 'Бот Вахо'];

class RoomError extends Error {
  constructor(message, status = 400, code = 'bad_request') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const rooms = new Map(); // код -> комната
const userRoom = new Map(); // userId -> код комнаты

const randInt = (min, max) => crypto.randomInt(min, max + 1);
const cryptoRng = () => crypto.randomInt(0, 2 ** 32) / 2 ** 32;

function cleanName(name) {
  const text = String(name || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24);
  return text || 'Игрок';
}

function newCode() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[randInt(0, CODE_ALPHABET.length - 1)];
    if (!rooms.has(code)) return code;
  }
  throw new RoomError('Не удалось создать комнату, попробуйте ещё раз.', 503, 'busy');
}

const normalizeCode = (code) => String(code || '').trim().toUpperCase();

function getRoom(code) {
  const room = rooms.get(normalizeCode(code));
  if (!room) throw new RoomError('Комната не найдена или уже закрыта.', 404, 'not_found');
  return room;
}

const seatOf = (room, userId) => room.seats.findIndex((s) => s.userId === userId);
function mustSit(room, userId) {
  const idx = seatOf(room, userId);
  if (idx < 0) throw new RoomError('Вы не участник этой комнаты.', 403, 'not_member');
  return idx;
}
const isHost = (room, userId) => room.seats[0]?.userId === userId; // хозяин - всегда первое место среди людей
const humans = (room) => room.seats.filter((s) => !s.bot);

/* ----------------------------------------------------------- оповещения */

function flush(room) {
  const waiters = room.waiters.splice(0);
  waiters.forEach((w) => { clearTimeout(w.timer); w.send({ version: room.version, ...viewOf(room, w.userId) }); });
}

function clearTimers(room) {
  clearTimeout(room.turnTimer);
  clearTimeout(room.botTimer);
  room.turnTimer = null;
  room.botTimer = null;
}

/** Любое изменение: поднимаем версию, перезапускаем таймеры, будим подписчиков. */
function touch(room) {
  room.version += 1;
  room.updated = Date.now();
  schedule(room);
  flush(room);
}

function applyAndTouch(room, seatIdx, action) {
  engine.apply(room.game, seatIdx, action);
  if (room.game.finished) { room.status = 'finished'; clearTimers(room); settleBets(room); }
  touch(room);
}

/* ------------------------------------------------------------- ставки */

const stakeKey = (room) => `durak:${room.code}`;

function betError(err) { return new RoomError(err.message, 409, 'bet'); }

/** Партия окончена: банк делят поровну все оставшиеся в комнате, кроме дурака. Ушедшие посреди партии ставку теряют. */
function settleBets(room) {
  if (!room.stakers) return;
  const stakers = room.stakers;
  room.stakers = null;
  const bet = room.settings.bet;
  const loserId = room.game.loser;
  const present = room.seats.filter((s) => !s.bot && s.userId);
  let winners = loserId === null ? present : present.filter((s) => s.id !== loserId);
  if (!winners.length) winners = present;
  const payouts = {};
  if (winners.length) {
    const pot = bet * stakers.length;
    const share = Math.floor(pot / winners.length);
    winners.forEach((s, i) => { payouts[s.userId] = share + (i === 0 ? pot - share * winners.length : 0); });
  }
  stakes.settle(stakeKey(room), payouts);
  room.results = {};
  stakers.forEach((st) => { room.results[st.userId] = (payouts[st.userId] || 0) - bet; });
}

function schedule(room) {
  clearTimers(room);
  if (room.status !== 'playing' || !room.game || room.game.finished) { room.deadline = null; return; }

  const actors = engine.actors(room.game);
  room.deadline = Date.now() + room.settings.turnSec * 1000;

  // таймер хода: бездействующих игроков "подталкиваем" автоходом
  const version = room.version;
  room.turnTimer = setTimeout(() => {
    if (room.version !== version || room.status !== 'playing') return;
    for (const idx of engine.actors(room.game)) {
      const move = engine.autoMove(room.game, idx);
      if (!move) continue;
      try { applyAndTouch(room, idx, move); return; } catch (err) { /* ход уже недопустим - пробуем следующего */ }
    }
  }, room.settings.turnSec * 1000 + 250);
  room.turnTimer.unref?.();

  // боты ходят с небольшой "человеческой" задержкой
  const botActor = actors.find((idx) => room.seats[idx].bot);
  if (botActor !== undefined) {
    room.botTimer = setTimeout(() => {
      if (room.version !== version || room.status !== 'playing') return;
      const move = engine.botMove(room.game, botActor, cryptoRng) || engine.autoMove(room.game, botActor);
      if (!move) return;
      try { applyAndTouch(room, botActor, move); } catch (err) { console.error('durak bot move error:', err.message); }
    }, randInt(botDelay.min, botDelay.max));
    room.botTimer.unref?.();
  }
}

/* ---------------------------------------------------------------- вид */

function viewOf(room, userId) {
  const mySeat = seatOf(room, userId);
  const now = Date.now();
  const seats = room.seats.map((s, i) => ({
    name: s.name,
    bot: s.bot,
    host: i === 0,
    you: i === mySeat,
    online: s.bot || now - (s.lastSeen || 0) < ONLINE_WINDOW_MS,
  }));
  const out = {
    room: {
      code: room.code,
      status: room.status,
      max: room.settings.max,
      turnSec: room.settings.turnSec,
      bet: room.settings.bet || 0,
      myDelta: room.results && room.results[userId] !== undefined ? room.results[userId] : null,
      seats,
      mySeat,
      isHost: mySeat === 0,
    },
    game: null,
    balance: userId ? peekBalance(userId) : null,
  };
  if (room.game) {
    const view = engine.viewFor(room.game, mySeat);
    const loserSeat = room.game.finished && room.game.loser !== null ? room.game.players.findIndex((p) => p.id === room.game.loser) : -1;
    out.game = {
      ...view,
      players: view.players.map((p, i) => ({ ...p, name: seats[i].name, bot: seats[i].bot, online: seats[i].online, you: i === mySeat })),
      actors: engine.actors(room.game),
      deadline: room.deadline,
      serverTime: now,
      loserSeat,
      draw: room.game.finished && room.game.loser === null,
    };
  }
  return out;
}

/* ------------------------------------------------------------ операции */

function leaveCurrent(userId) {
  const code = userRoom.get(userId);
  if (!code) return;
  const room = rooms.get(code);
  if (room) leave(room, userId);
  userRoom.delete(userId);
}

function createRoom(user, { max = 2, turnSec = 60, bet = 0 } = {}) {
  let stake = 0;
  try { stake = stakes.parseBet(bet); } catch (err) { throw betError(err); }
  const size = Math.min(4, Math.max(2, Number(max) || 2));
  const seconds = TURN_SECONDS.includes(Number(turnSec)) ? Number(turnSec) : 60;
  leaveCurrent(user.id);
  const room = {
    code: newCode(), status: 'lobby', settings: { max: size, turnSec: seconds, bet: stake },
    seats: [{ userId: user.id, id: `u${user.id}`, name: cleanName(user.name), bot: false, lastSeen: Date.now() }],
    game: null, version: 1, updated: Date.now(), created: Date.now(), waiters: [], deadline: null, turnTimer: null, botTimer: null, botCounter: 0,
  };
  rooms.set(room.code, room);
  userRoom.set(user.id, room.code);
  return room;
}

function join(room, user) {
  const existing = seatOf(room, user.id);
  if (existing >= 0) { room.seats[existing].lastSeen = Date.now(); return room; }
  if (room.status !== 'lobby') throw new RoomError('Партия уже идёт - присоединиться нельзя.', 409, 'in_progress');
  if (room.seats.length >= room.settings.max) throw new RoomError('В комнате нет свободных мест.', 409, 'full');
  leaveCurrent(user.id);
  room.seats.push({ userId: user.id, id: `u${user.id}`, name: cleanName(user.name), bot: false, lastSeen: Date.now() });
  userRoom.set(user.id, room.code);
  touch(room);
  return room;
}

function dropRoom(room) {
  clearTimers(room);
  stakes.refund(stakeKey(room));
  room.waiters.splice(0).forEach((w) => { clearTimeout(w.timer); w.send({ closed: true }); });
  room.seats.forEach((s) => { if (!s.bot && userRoom.get(s.userId) === room.code) userRoom.delete(s.userId); });
  rooms.delete(room.code);
}

function leave(room, userId) {
  const idx = seatOf(room, userId);
  if (idx < 0) return;
  userRoom.delete(userId);

  if (room.status === 'playing') {
    // Ушедшего заменяет бот: карты на руках остаются, партия продолжается у остальных.
    const seat = room.seats[idx];
    seat.bot = true;
    seat.userId = null;
    seat.forfeit = true;
    seat.name = `${seat.name} 🤖`;
    if (!humans(room).length) { dropRoom(room); return; }
    touch(room);
    return;
  }
  room.seats.splice(idx, 1);
  if (!humans(room).length) { dropRoom(room); return; }
  // хозяин - первое место: если ушёл он, ставим первым ближайшего человека
  if (idx === 0) {
    const firstHuman = room.seats.findIndex((s) => !s.bot);
    if (firstHuman > 0) room.seats.unshift(...room.seats.splice(firstHuman, 1));
  }
  touch(room);
}

function addBot(room, userId) {
  if (!isHost(room, userId)) throw new RoomError('Только хозяин комнаты может добавлять ботов.', 403, 'forbidden');
  if (room.status !== 'lobby') throw new RoomError('Бота можно добавить только до начала партии.', 409, 'in_progress');
  if (room.seats.length >= room.settings.max) throw new RoomError('В комнате нет свободных мест.', 409, 'full');
  room.botCounter += 1;
  room.seats.push({ userId: null, id: `b${room.botCounter}`, name: BOT_NAMES[(room.botCounter - 1) % BOT_NAMES.length], bot: true });
  touch(room);
}

function kick(room, userId, seat) {
  if (!isHost(room, userId)) throw new RoomError('Только хозяин комнаты может убирать игроков.', 403, 'forbidden');
  if (room.status !== 'lobby') throw new RoomError('Убирать игроков можно только до начала партии.', 409, 'in_progress');
  const idx = Number(seat);
  if (!Number.isInteger(idx) || idx <= 0 || idx >= room.seats.length) throw new RoomError('Некорректное место.');
  const [removed] = room.seats.splice(idx, 1);
  if (!removed.bot && userRoom.get(removed.userId) === room.code) userRoom.delete(removed.userId);
  touch(room);
}

function configure(room, userId, { max, turnSec, bet }) {
  if (!isHost(room, userId)) throw new RoomError('Настройки меняет хозяин комнаты.', 403, 'forbidden');
  if (room.status !== 'lobby') throw new RoomError('Настройки меняются до начала партии.', 409, 'in_progress');
  if (max !== undefined) {
    const size = Math.min(4, Math.max(2, Number(max) || 2));
    if (size < room.seats.length) throw new RoomError('Мест не может быть меньше, чем игроков в комнате.');
    room.settings.max = size;
  }
  if (turnSec !== undefined && TURN_SECONDS.includes(Number(turnSec))) room.settings.turnSec = Number(turnSec);
  if (bet !== undefined) {
    try { room.settings.bet = stakes.parseBet(bet); } catch (err) { throw betError(err); }
  }
  touch(room);
}

function startGame(room) {
  const bet = room.settings.bet || 0;
  room.results = null;
  room.stakers = null;
  if (bet > 0) {
    if (room.seats.some((s) => s.bot)) throw new RoomError('Со ставкой играют только люди: уберите ботов или отключите ставку.', 409, 'bet');
    const players = room.seats.map((s) => ({ userId: s.userId, id: s.id, name: s.name }));
    try { stakes.hold(stakeKey(room), players, bet); } catch (err) { throw betError(err); }
    room.stakers = players;
  }
  room.game = engine.createGame(room.seats.map((s) => s.id), cryptoRng);
  room.status = 'playing';
  touch(room);
}

function start(room, userId) {
  if (!isHost(room, userId)) throw new RoomError('Начать партию может только хозяин комнаты.', 403, 'forbidden');
  if (room.status !== 'lobby') throw new RoomError('Партия уже идёт.', 409, 'in_progress');
  if (room.seats.length < 2) throw new RoomError('Для игры нужно минимум два игрока - добавьте друга или бота.', 409, 'not_enough');
  startGame(room);
}

function rematch(room, userId) {
  if (!isHost(room, userId)) throw new RoomError('Новую партию начинает хозяин комнаты.', 403, 'forbidden');
  if (room.status !== 'finished') throw new RoomError('Текущая партия ещё не окончена.', 409, 'in_progress');
  // вышедшие люди уже заменены ботами; если людей кроме хозяина не осталось, всё равно можно играть с ботами
  startGame(room);
}

function act(room, userId, action) {
  const idx = mustSit(room, userId);
  if (room.status !== 'playing') throw new RoomError('Партия не идёт.', 409, 'not_playing');
  room.seats[idx].lastSeen = Date.now();
  try {
    applyAndTouch(room, idx, action);
  } catch (err) {
    if (err instanceof engine.RuleError) throw new RoomError(err.message, 422, 'rule');
    throw err;
  }
}

/** Подписка на изменения (долгий опрос). Возвращает функцию отмены. */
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

/** Комната пользователя, если он в какой-то сидит (для кнопки "Продолжить"). */
function roomOf(userId) {
  const code = userRoom.get(userId);
  const room = code && rooms.get(code);
  return room || null;
}

// Уборка забытых комнат.
const sweeper = setInterval(() => {
  const now = Date.now();
  rooms.forEach((room) => {
    const ttl = room.status === 'lobby' ? LOBBY_TTL_MS : PLAYING_TTL_MS;
    if (now - room.updated > ttl) dropRoom(room);
  });
}, 5 * 60 * 1000);
sweeper.unref?.();

module.exports = {
  RoomError, createRoom, getRoom, join, leave, addBot, kick, configure, start, rematch, act, subscribe, viewOf, roomOf, dropRoom,
  _rooms: rooms, TURN_SECONDS, _setBotDelay: (min, max) => { botDelay.min = min; botDelay.max = max; },
};
