const express = require('express');
const crypto = require('crypto');
const { getConfig } = require('../config');
const { getList } = require('../../utils/contentStore');
const { getBalance, getAccrualStatus, addBalance, touchActivity } = require('../../utils/economyStore');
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

/** Элементы списка - "слово" или "слово|Категория". Категория - первая подсказка игры. */
function wordleWords() {
  const entries = getList('wordleWords').map((raw) => {
    const [word, ...rest] = String(raw).split('|');
    return { word: normalizeWord(word), category: rest.join('|').trim().slice(0, 60) };
  }).filter((e) => e.word.length === WORDLE_LENGTH && /^[а-я]+$/.test(e.word));
  return entries.length ? entries : [{ word: 'книга', category: 'Школа и учёба' }];
}

// Подсказки: сначала область слова (категория), затем открываются отдельные буквы. Последнюю букву не открываем.
const WORDLE_LETTER_HINTS = WORDLE_LENGTH - 2;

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

/* --------------------------------------------------------------- рулетка */

// Европейская рулетка: числа 0-36, одно зеро. Можно поставить на несколько позиций за один спин.
const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const MAX_ROULETTE_BETS = 24;
const colorOf = (n) => (n === 0 ? 'green' : RED_NUMBERS.has(n) ? 'red' : 'black');

// Тип ставки -> { проверка выигрыша, множитель выплаты (ставка возвращается сверху) }
const ROULETTE_BETS = {
  straight: { win: (n, v) => n === v, pays: 35, valid: (v) => Number.isInteger(v) && v >= 0 && v <= 36 },
  color: { win: (n, v) => n !== 0 && colorOf(n) === v, pays: 1, valid: (v) => v === 'red' || v === 'black' },
  parity: { win: (n, v) => n !== 0 && (n % 2 === 0) === (v === 'even'), pays: 1, valid: (v) => v === 'even' || v === 'odd' },
  half: { win: (n, v) => n !== 0 && (v === 'low' ? n <= 18 : n >= 19), pays: 1, valid: (v) => v === 'low' || v === 'high' },
  dozen: { win: (n, v) => n >= v * 12 - 11 && n <= v * 12 && n !== 0, pays: 2, valid: (v) => v === 1 || v === 2 || v === 3 },
  column: { win: (n, v) => n !== 0 && n % 3 === v % 3, pays: 2, valid: (v) => v === 1 || v === 2 || v === 3 },
};

/** Разбирает и проверяет ставки; возвращает { bets } или { error }. */
function parseRouletteBets(raw) {
  if (!Array.isArray(raw) || !raw.length) return { error: 'Сделайте хотя бы одну ставку.' };
  if (raw.length > MAX_ROULETTE_BETS) return { error: `Не больше ${MAX_ROULETTE_BETS} ставок за раунд.` };
  const bets = [];
  for (const item of raw) {
    const rule = ROULETTE_BETS[item?.type];
    const value = item?.value;
    const amount = Number(item?.amount);
    if (!rule || !rule.valid(value)) return { error: 'Некорректная ставка.' };
    if (!Number.isInteger(amount) || amount < MIN_BET) return { error: `Минимальная ставка на позицию - ${MIN_BET}.` };
    bets.push({ type: item.type, value, amount });
  }
  const total = bets.reduce((sum, b) => sum + b.amount, 0);
  if (total > MAX_BET) return { error: `Максимальная сумма ставок - ${MAX_BET}.` };
  return { bets, total };
}

function playRoulette(bets) {
  const number = randomInt(0, 36);
  const results = bets.map((b) => {
    const rule = ROULETTE_BETS[b.type];
    const won = rule.win(number, b.value);
    return { ...b, won, payout: won ? b.amount * (rule.pays + 1) : 0 };
  });
  return { number, color: colorOf(number), results, payout: results.reduce((sum, r) => sum + r.payout, 0) };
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

  /* --- вордл --- */
  router.post('/wordle/new', (req, res) => {
    const entry = pickRandom(wordleWords());
    const token = sealToken({ w: entry.word, c: entry.category, t: 0, cat: 0, r: [], u: req.auth.user.id, exp: Date.now() + WORDLE_TOKEN_TTL_MS });
    res.json({ token, length: WORDLE_LENGTH, maxTries: WORDLE_TRIES, hints: (entry.category ? 1 : 0) + WORDLE_LETTER_HINTS });
  });

  router.post('/wordle/hint', (req, res) => {
    const state = openToken(req.body?.token);
    if (!state || state.u !== req.auth.user.id || state.exp < Date.now()) return fail(res, 400, 'Игра устарела. Начните новую.', 'expired');
    if (state.t >= WORDLE_TRIES) return fail(res, 409, 'Игра уже закончена.', 'finished');

    const revealed = Array.isArray(state.r) ? state.r : [];
    let hint;
    let next;
    if (state.c && !state.cat) {
      hint = { kind: 'category', text: state.c };
      next = { ...state, cat: 1 };
    } else {
      if (revealed.length >= WORDLE_LETTER_HINTS) return fail(res, 409, 'Подсказки закончились.', 'no_hints');
      const free = [...Array(WORDLE_LENGTH).keys()].filter((i) => !revealed.includes(i));
      const pos = free[randomInt(0, free.length - 1)];
      hint = { kind: 'letter', pos, letter: state.w[pos] };
      next = { ...state, r: [...revealed, pos] };
    }
    const total = (state.c ? 1 : 0) + WORDLE_LETTER_HINTS;
    const used = (next.cat ? 1 : 0) + next.r.length;
    return res.json({ hint, left: total - used, token: sealToken(next) });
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
      category: done ? (state.c || '') : null,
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

  /* --- рулетка --- */
  router.post('/roulette/spin', (req, res) => {
    const id = req.auth.user.id;
    const parsed = parseRouletteBets(req.body?.bets);
    if (parsed.error) return fail(res, 400, parsed.error);
    if (parsed.total > getBalance(id)) return fail(res, 400, 'Недостаточно средств на балансе.');

    addBalance(id, -parsed.total);
    const round = playRoulette(parsed.bets);
    if (round.payout) addBalance(id, round.payout);
    return res.json({
      number: round.number,
      color: round.color,
      results: round.results,
      totalBet: parsed.total,
      payout: round.payout,
      delta: round.payout - parsed.total,
      balance: getBalance(id),
    });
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

module.exports = { createGamesRouter, scoreGuess, score, normalizeWord, parseRouletteBets, playRoulette, colorOf };
