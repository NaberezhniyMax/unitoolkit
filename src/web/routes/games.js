const express = require('express');
const crypto = require('crypto');
const { getConfig } = require('../config');
const { getList } = require('../../utils/contentStore');
const { STARTING_BALANCE, getBalance, getAccrualStatus, setBalance, addBalance, touchActivity } = require('../../utils/economyStore');
const { rateLimit } = require('../rateLimit');

// Игры Mini App, которым нужен сервер: честный Вордл (слово не уходит на клиент), слоты и блэкджек
// на общем балансе с ботом, "Правда или действие" и "Города" (словари редактируются в Admin Panel).
// Крестики-нолики и "Угадай число" целиком работают в браузере (js/games/).

const MIN_BET = 10;
const MAX_BET = 1_000_000;
const BET_PRESETS = [10, 50, 100, 500];

const fail = (res, status, message, code = 'bad_request') => res.status(status).json({ error: code, message });

const randomInt = (min, max) => crypto.randomInt(min, max + 1);

function parseBet(value, balance) {
  const bet = Number(value);
  if (!Number.isInteger(bet) || bet < MIN_BET) return { error: `Минимальная ставка - ${MIN_BET}.` };
  if (bet > MAX_BET) return { error: `Максимальная ставка - ${MAX_BET}.` };
  if (bet > balance) return { error: 'Недостаточно средств на балансе.' };
  return { bet };
}

/* ------------------------------------------------------------------ Вордл */

const WORDLE_LENGTH = 5;
const WORDLE_TRIES = 6;
const WORDLE_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

const wordleKey = () => crypto.createHash('sha256').update(`${getConfig().botToken}|wordle`).digest();

// Токен хранит загаданное слово в зашифрованном виде (AES-GCM): клиент видит лишь непрозрачную строку,
// а сервер не держит состояния игры. Токен привязан к пользователю и номеру попытки.
function sealToken(payload) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', wordleKey(), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

function openToken(token) {
  try {
    const raw = Buffer.from(String(token), 'base64url');
    if (raw.length < 29 || raw.length > 400) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', wordleKey(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const payload = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
    return payload && typeof payload.w === 'string' && Number.isInteger(payload.t) ? payload : null;
  } catch (err) {
    return null;
  }
}

const normalizeWord = (s) => String(s || '').trim().toLowerCase().replace(/ё/g, 'е');

/** Классическая оценка с учётом повторяющихся букв: correct / present / absent. */
function scoreGuess(answer, guess) {
  const marks = Array(guess.length).fill('absent');
  const left = {};
  for (let i = 0; i < guess.length; i += 1) {
    if (guess[i] === answer[i]) marks[i] = 'correct';
    else left[answer[i]] = (left[answer[i]] || 0) + 1;
  }
  for (let i = 0; i < guess.length; i += 1) {
    if (marks[i] === 'correct') continue;
    if (left[guess[i]] > 0) { marks[i] = 'present'; left[guess[i]] -= 1; }
  }
  return marks;
}

function wordleWords() {
  const words = getList('wordleWords').map(normalizeWord).filter((w) => w.length === WORDLE_LENGTH && /^[а-я]+$/.test(w));
  return words.length ? words : ['книга'];
}

/* --------------------------------------------------------------- слоты */

const SLOT_SYMBOLS = [
  { icon: '🍒', weight: 30, payout: 2 },
  { icon: '🍋', weight: 23, payout: 3 },
  { icon: '🍇', weight: 20, payout: 5 },
  { icon: '🔔', weight: 15, payout: 10 },
  { icon: '💎', weight: 8, payout: 20 },
  { icon: '7️⃣', weight: 4, payout: 50 },
];
const SLOT_TOTAL = SLOT_SYMBOLS.reduce((sum, s) => sum + s.weight, 0);

function pickSymbol() {
  let roll = randomInt(0, SLOT_TOTAL - 1);
  for (const symbol of SLOT_SYMBOLS) {
    if (roll < symbol.weight) return symbol;
    roll -= symbol.weight;
  }
  return SLOT_SYMBOLS[SLOT_SYMBOLS.length - 1];
}

/* ------------------------------------------------------------ блэкджек */

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['♠', '♥', '♦', '♣'];
const BJ_TTL_MS = 30 * 60 * 1000;
const blackjackGames = new Map(); // userId -> { deck, player, dealer, bet, at }

function shuffledDeck() {
  const deck = [];
  SUITS.forEach((suit) => RANKS.forEach((rank) => deck.push({ rank, suit })));
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function score(hand) {
  let total = 0;
  let aces = 0;
  hand.forEach((card) => {
    if (card.rank === 'A') { total += 11; aces += 1; } else if (['J', 'Q', 'K'].includes(card.rank)) total += 10; else total += Number(card.rank);
  });
  while (total > 21 && aces > 0) { total -= 10; aces -= 1; }
  return total;
}

const cardView = (c) => ({ rank: c.rank, suit: c.suit, red: c.suit === '♥' || c.suit === '♦' });

function bjView(game, userId, result = null) {
  const done = Boolean(result);
  return {
    status: done ? 'done' : 'playing',
    bet: game.bet,
    player: game.player.map(cardView),
    playerScore: score(game.player),
    dealer: game.dealer.map((c, i) => (done || i === 0 ? cardView(c) : null)), // вторая карта дилера скрыта
    dealerScore: done ? score(game.dealer) : null,
    result,
    balance: getBalance(userId),
  };
}

function finishBlackjack(userId, game, { dealerPlays }) {
  if (dealerPlays) {
    while (score(game.dealer) < 17) game.dealer.push(game.deck.pop());
  }
  const p = score(game.player);
  const d = score(game.dealer);
  let outcome;
  if (p > 21) outcome = { kind: 'lose', text: 'Перебор! Дилер выиграл.', credit: 0 };
  else if (d > 21) outcome = { kind: 'win', text: 'У дилера перебор - вы выиграли!', credit: game.bet * 2 };
  else if (p > d) outcome = { kind: 'win', text: 'Вы выиграли!', credit: game.bet * 2 };
  else if (p < d) outcome = { kind: 'lose', text: 'Дилер выиграл.', credit: 0 };
  else outcome = { kind: 'push', text: 'Ничья. Ставка возвращена.', credit: game.bet };

  if (outcome.credit) addBalance(userId, outcome.credit);
  blackjackGames.delete(userId);
  return bjView(game, userId, { kind: outcome.kind, text: outcome.text, delta: outcome.credit - game.bet });
}

function activeBlackjack(userId) {
  const game = blackjackGames.get(userId);
  if (game && Date.now() - game.at > BJ_TTL_MS) {
    blackjackGames.delete(userId); // ставка по брошенному раунду сгорает, как и в боте
    return null;
  }
  return game || null;
}

/* ---------------------------------------------------------------- города */

const SKIP_ENDING = ['ь', 'ъ', 'ы'];
const normCity = (s) => String(s || '').trim().toLowerCase().replace(/ё/g, 'е').replace(/й/g, 'и').replace(/\s+/g, ' ');
function nextLetter(normalized) {
  const last = normalized.split(/[\s-]+/).pop();
  let letter = last.slice(-1);
  if (SKIP_ENDING.includes(letter)) letter = last.slice(-2, -1) || letter;
  return letter;
}
const pickRandom = (list) => list[randomInt(0, list.length - 1)];

/* ------------------------------------------------------------------ роутер */

function createGamesRouter() {
  const router = express.Router();
  const limiter = rateLimit({ windowMs: 60 * 1000, max: 120, key: (req) => `games:${req.auth.user.id}`, message: 'Слишком быстро. Подождите немного.' });
  router.use(limiter);
  router.use((req, res, next) => { touchActivity(req.auth.user.id); next(); });

  /* --- кошелёк --- */
  router.get('/wallet', (req, res) => {
    const status = getAccrualStatus(req.auth.user.id);
    res.json({ balance: status.balance, minBet: MIN_BET, presets: BET_PRESETS, accrual: { amount: status.amount, msUntilNext: status.msUntilNext } });
  });

  router.post('/claim', (req, res) => {
    const id = req.auth.user.id;
    if (getBalance(id) >= MIN_BET) return fail(res, 409, 'Баланс ещё позволяет делать ставки.', 'not_needed');
    return res.json({ balance: setBalance(id, STARTING_BALANCE) });
  });

  /* --- вордл --- */
  router.post('/wordle/new', (req, res) => {
    const word = pickRandom(wordleWords());
    const token = sealToken({ w: word, t: 0, u: req.auth.user.id, exp: Date.now() + WORDLE_TOKEN_TTL_MS });
    res.json({ token, length: WORDLE_LENGTH, maxTries: WORDLE_TRIES });
  });

  router.post('/wordle/guess', (req, res) => {
    const state = openToken(req.body?.token);
    if (!state || state.u !== req.auth.user.id || state.exp < Date.now()) return fail(res, 400, 'Игра устарела. Начните новую.', 'expired');
    if (state.t >= WORDLE_TRIES) return fail(res, 409, 'Попытки закончились.', 'finished');

    const guess = normalizeWord(req.body?.guess);
    if (!/^[а-я]+$/.test(guess) || guess.length !== WORDLE_LENGTH) return fail(res, 422, `Нужно слово из ${WORDLE_LENGTH} русских букв.`, 'invalid_word');

    const marks = scoreGuess(state.w, guess);
    const tries = state.t + 1;
    const solved = guess === state.w;
    const done = solved || tries >= WORDLE_TRIES;
    return res.json({
      marks,
      tries,
      solved,
      done,
      answer: done ? state.w : null,
      token: done ? null : sealToken({ ...state, t: tries }),
    });
  });

  /* --- слоты --- */
  router.get('/slots/paytable', (req, res) => {
    res.json({ symbols: SLOT_SYMBOLS.slice().reverse().map((s) => ({ icon: s.icon, payout: s.payout })) });
  });

  router.post('/slots/spin', (req, res) => {
    const id = req.auth.user.id;
    const parsed = parseBet(req.body?.bet, getBalance(id));
    if (parsed.error) return fail(res, 400, parsed.error);

    addBalance(id, -parsed.bet);
    const reels = [pickSymbol(), pickSymbol(), pickSymbol()];
    const [a, b, c] = reels;
    let outcome;
    if (a.icon === b.icon && b.icon === c.icon) outcome = { kind: 'jackpot', credit: parsed.bet * a.payout };
    else if (a.icon === b.icon || b.icon === c.icon || a.icon === c.icon) outcome = { kind: 'push', credit: parsed.bet };
    else outcome = { kind: 'lose', credit: 0 };
    if (outcome.credit) addBalance(id, outcome.credit);

    res.json({ reels: reels.map((s) => s.icon), kind: outcome.kind, bet: parsed.bet, delta: outcome.credit - parsed.bet, balance: getBalance(id) });
  });

  /* --- блэкджек --- */
  router.get('/blackjack/state', (req, res) => {
    const game = activeBlackjack(req.auth.user.id);
    res.json(game ? bjView(game, req.auth.user.id) : { status: 'idle', balance: getBalance(req.auth.user.id) });
  });

  router.post('/blackjack/deal', (req, res) => {
    const id = req.auth.user.id;
    if (activeBlackjack(id)) return fail(res, 409, 'Раунд уже идёт.', 'in_progress');
    const parsed = parseBet(req.body?.bet, getBalance(id));
    if (parsed.error) return fail(res, 400, parsed.error);

    addBalance(id, -parsed.bet);
    const deck = shuffledDeck();
    const game = { deck, player: [deck.pop(), deck.pop()], dealer: [deck.pop(), deck.pop()], bet: parsed.bet, at: Date.now() };

    if (score(game.player) === 21) {
      // Натуральный блэкджек: раунд закрывается сразу, выплата 3:2.
      const dealer21 = score(game.dealer) === 21;
      const credit = dealer21 ? game.bet : game.bet + Math.round(game.bet * 1.5);
      addBalance(id, credit);
      return res.json(bjView(game, id, {
        kind: dealer21 ? 'push' : 'win',
        text: dealer21 ? 'У обоих блэкджек - ничья. Ставка возвращена.' : 'Блэкджек! Выплата 3:2.',
        delta: credit - game.bet,
      }));
    }
    blackjackGames.set(id, game);
    return res.json(bjView(game, id));
  });

  router.post('/blackjack/hit', (req, res) => {
    const id = req.auth.user.id;
    const game = activeBlackjack(id);
    if (!game) return fail(res, 409, 'Нет активного раунда.', 'no_game');
    game.player.push(game.deck.pop());
    game.at = Date.now();
    if (score(game.player) > 21) return res.json(finishBlackjack(id, game, { dealerPlays: false }));
    if (score(game.player) === 21) return res.json(finishBlackjack(id, game, { dealerPlays: true }));
    return res.json(bjView(game, id));
  });

  router.post('/blackjack/stand', (req, res) => {
    const id = req.auth.user.id;
    const game = activeBlackjack(id);
    if (!game) return fail(res, 409, 'Нет активного раунда.', 'no_game');
    return res.json(finishBlackjack(id, game, { dealerPlays: true }));
  });

  /* --- правда или действие --- */
  router.get('/tod', (req, res) => {
    const mode = ['truth', 'dare'].includes(req.query.mode) ? req.query.mode : pickRandom(['truth', 'dare']);
    const list = getList(mode);
    res.json({ mode, text: pickRandom(list) });
  });

  /* --- города --- */
  router.post('/cities/move', (req, res) => {
    const city = String(req.body?.city || '').trim();
    const letter = req.body?.letter ? normCity(req.body.letter).charAt(0) : null;
    const used = new Set((Array.isArray(req.body?.used) ? req.body.used : []).slice(0, 600).map(normCity));

    if (!city || city.length > 40) return res.json({ ok: false, reason: 'Название города выглядит некорректно.' });
    if (!/^[а-яёА-ЯЁ\s-]+$/.test(city)) return res.json({ ok: false, reason: 'Используйте только русские буквы.' });
    const normalized = normCity(city);
    if (letter && normalized.charAt(0) !== letter) return res.json({ ok: false, reason: `Город должен начинаться на букву «${letter.toUpperCase()}».` });

    const cities = getList('cities');
    const known = cities.find((c) => normCity(c) === normalized);
    if (!known) return res.json({ ok: false, reason: 'Не знаю такого города. Попробуйте другой.' });
    if (used.has(normalized)) return res.json({ ok: false, reason: 'Этот город уже был назван.' });

    used.add(normalized);
    const botLetter = nextLetter(normalized);
    const candidates = cities.filter((c) => normCity(c).charAt(0) === botLetter && !used.has(normCity(c)));
    if (!candidates.length) return res.json({ ok: true, city: known, bot: null, botLetter: botLetter.toUpperCase() });

    const bot = pickRandom(candidates);
    return res.json({ ok: true, city: known, bot, nextLetter: nextLetter(normCity(bot)).toUpperCase() });
  });

  router.post('/cities/hint', (req, res) => {
    const letter = req.body?.letter ? normCity(req.body.letter).charAt(0) : null;
    const used = new Set((Array.isArray(req.body?.used) ? req.body.used : []).slice(0, 600).map(normCity));
    const candidates = getList('cities').filter((c) => (!letter || normCity(c).charAt(0) === letter) && !used.has(normCity(c)));
    res.json({ hint: candidates.length ? pickRandom(candidates) : null });
  });

  return router;
}

module.exports = { createGamesRouter, scoreGuess, score, normalizeWord };
