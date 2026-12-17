const crypto = require('crypto');
const { evaluate, categoryOf, CATEGORY } = require('../engine/evaluator');
const { rankOf, suitOf } = require('../engine/deck');

// Мозг бота. Решение принимается ТОЛЬКО по публичному виду стола и своим картам (ТЗ 7.1): функция decide()
// не получает ни колоду, ни чужие карты - их нет в объекте view, который строит botView().
//
//   view = { street, board, pot, blinds, button, currentBet, lastRaiseSize, me: {seat, hole, stack, bet},
//            players: [{seat, stack, bet, total, folded, allIn}], log, legal }
// Лимит времени на решение - 150 мс: Monte Carlo останавливается по часам, при нехватке данных - упрощённая эвристика.

const LEVELS = {
  easy: { sims: 0 },
  medium: { sims: 400, budgetMs: 120 },
  hard: { sims: 700, budgetMs: 130 },
};
const DECISION_BUDGET_MS = 150;

/** Быстрый детерминируемый генератор (mulberry32); сид берётся из crypto или задаётся в тестах. */
function makeRng(seed = crypto.randomBytes(4).readUInt32BE()) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Публичный вид для бота: без колоды и чужих карт. */
function botView(state, seat, legal) {
  const me = state.players.find((p) => p.seat === seat);
  return {
    street: state.street, board: state.board.slice(), pot: state.players.reduce((s, p) => s + p.total, 0),
    blinds: { ...state.blinds }, button: state.button, currentBet: state.currentBet, lastRaiseSize: state.lastRaiseSize,
    me: { seat, hole: me.hole.slice(), stack: me.stack, bet: me.bet },
    players: state.players.map((p) => ({ seat: p.seat, stack: p.stack, bet: p.bet, total: p.total, folded: p.folded, allIn: p.allIn })),
    log: state.log.map((l) => ({ ...l })),
    legal,
  };
}

/* ------------------------------------------------------------ оценка силы */

/** Формула Chen: оценка стартовой руки, примерно от -1 до 20. */
function chen(hole) {
  const [a, b] = hole.map(rankOf).sort((x, y) => y - x);
  const pts = (r) => (r === 12 ? 10 : r === 11 ? 8 : r === 10 ? 7 : r === 9 ? 6 : (r + 2) / 2);
  let score = pts(a);
  const pair = a === b;
  if (pair) score = Math.max(5, score * 2);
  if (suitOf(hole[0]) === suitOf(hole[1])) score += 2;
  if (!pair) {
    const gap = a - b - 1;
    score -= gap === 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
    if (gap <= 1 && a < 10) score += 1;
  }
  return Math.ceil(score);
}

/** Шансы выиграть против `opponents` случайных рук (ничья считается половиной). Останавливается по времени. */
function equity(hole, board, opponents, rng, { sims, budgetMs }) {
  const known = new Set([...hole, ...board]);
  const pool = [];
  for (let c = 0; c < 52; c += 1) if (!known.has(c)) pool.push(c);
  const needBoard = 5 - board.length;
  const draw = opponents * 2 + needBoard;
  const deadline = Date.now() + budgetMs;
  let done = 0; let score = 0;
  while (done < sims) {
    if ((done & 31) === 0 && done > 0 && Date.now() > deadline) break;
    for (let i = 0; i < draw; i += 1) { // частичная перетасовка: нужные карты - в начале пула
      const j = i + Math.floor(rng() * (pool.length - i));
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    const full = board.concat(pool.slice(0, needBoard));
    const mine = evaluate([...hole, ...full]);
    let best = -1; let ties = 0;
    for (let o = 0; o < opponents; o += 1) {
      const base = needBoard + o * 2;
      const s = evaluate([pool[base], pool[base + 1], ...full]);
      if (s > best) { best = s; ties = 1; } else if (s === best) ties += 1;
    }
    if (mine > best) score += 1; else if (mine === best) score += 1 / (ties + 1);
    done += 1;
  }
  return { equity: done ? score / done : null, sims: done };
}

/** Грубая сила без симуляций (запасной вариант и Лёгкий уровень): 0..1. */
function quickStrength(view) {
  const { hole } = view.me;
  if (!view.board.length) return Math.min(1, Math.max(0, (chen(hole) + 1) / 20));
  const cat = categoryOf(evaluate([...hole, ...view.board]));
  const base = [0.18, 0.42, 0.66, 0.74, 0.82, 0.86, 0.93, 0.98, 1][cat];
  if (cat === CATEGORY.PAIR) { // пара с картой борда слабее, чем карманная/старшая
    const top = Math.max(...view.board.map(rankOf));
    const mine = Math.max(...hole.map(rankOf));
    if (hole.some((c) => rankOf(c) === top) || rankOf(hole[0]) === rankOf(hole[1])) return Math.min(0.62, base + (mine > 9 ? 0.1 : 0.04));
    return base - 0.1;
  }
  return base;
}

/* ------------------------------------------------------------ позиция и текстура */

/** 0 - ранняя позиция ... 1 - баттон. Блайнды считаются ранними (ходят после флопа первыми). */
function positionOf(view) {
  const seats = view.players.map((p) => p.seat);
  const n = seats.length;
  const i = seats.indexOf(view.me.seat);
  const b = seats.indexOf(view.button);
  const fromButton = (i - b + n) % n; // 0 = баттон, 1 = SB, 2 = BB, ...
  if (fromButton === 0) return 1;
  if (n === 2) return 0.2;
  if (fromButton <= 2) return 0.15;
  return 0.35 + (0.5 * (fromButton - 3)) / Math.max(1, n - 4);
}

/** Мокрота борда 0..1: связанные и одномастные борды опаснее. */
function boardWetness(board) {
  if (board.length < 3) return 0;
  const suits = [0, 0, 0, 0];
  board.forEach((c) => { suits[suitOf(c)] += 1; });
  const ranks = [...new Set(board.map(rankOf))].sort((a, b) => a - b);
  let connect = 0;
  for (let i = 1; i < ranks.length; i += 1) if (ranks[i] - ranks[i - 1] <= 2) connect += 1;
  return Math.min(1, (Math.max(...suits) >= 3 ? 0.5 : Math.max(...suits) === 2 ? 0.2 : 0) + connect * 0.2);
}

/* ------------------------------------------------------------ приведение действия к допустимому */

function toLegal(a, legal, view) {
  const act = { ...a };
  const { currentBet } = legal;
  if (act.type === 'fold' && legal.canCheck) return { type: 'check' };
  if (act.type === 'check' && !legal.canCheck) return legal.canCall ? { type: 'call' } : { type: 'fold' };
  if (act.type === 'call' && !legal.canCall) return legal.canCheck ? { type: 'check' } : { type: 'fold' };
  if (act.type === 'bet' || act.type === 'raise') {
    if (!legal.canBet && !legal.canRaise) return legal.canCall ? { type: 'call' } : { type: 'check' };
    const to = Math.round(Math.min(legal.maxTo, Math.max(legal.minTo, act.amount ?? legal.minTo)));
    if (to >= legal.maxTo) return { type: 'allin' };
    return { type: currentBet === 0 ? 'bet' : 'raise', amount: to };
  }
  if (act.type === 'allin' && !legal.canAllIn) return legal.canCall ? { type: 'call' } : { type: 'check' };
  return act;
}

/* ------------------------------------------------------------ решения по уровням */

const potOdds = (legal, pot) => (legal.callAmount > 0 ? legal.callAmount / (pot + legal.callAmount) : 0);

/** Размер ставки/рейза долей банка: открывающая ставка - от банка, рейз - от банка после колла. */
function sizeBet(view, fraction) {
  const { legal, pot } = view;
  const to = legal.currentBet === 0
    ? Math.round(pot * fraction)
    : legal.currentBet + Math.round((pot + legal.callAmount) * fraction);
  return Math.max(legal.minTo, Math.min(legal.maxTo, to));
}

function easy(view, rng) {
  const { legal } = view;
  const s = quickStrength(view) + (rng() - 0.5) * 0.25; // шум: оценка неточная
  const bluff = rng() < 0.05;
  if (legal.canCheck) {
    if ((s > 0.7 && rng() < 0.35) || bluff) return { type: 'bet', amount: sizeBet(view, 0.3 + rng() * 0.7) };
    return { type: 'check' };
  }
  const faced = legal.callAmount / Math.max(1, legal.stack + legal.callAmount);
  if (s > 0.8 && rng() < 0.1) return { type: 'raise', amount: sizeBet(view, 0.5 + rng() * 0.5) };
  if (s > 0.3 || (rng() < 0.2 && faced < 0.15)) return rng() < 0.85 || faced < 0.1 ? { type: 'call' } : { type: 'fold' }; // часто коллирует
  return { type: 'fold' };
}

/**
 * Средний: стартовые диапазоны по позиции, на постфлопе - эквити Monte Carlo против числа оппонентов и pot odds.
 * Сложный: то же + позиция и текстура борда в размере ставки, continuation bet, блеф с заданной частотой,
 * личный стиль и адаптация к частоте фолдов соперников за этим столом.
 */
function solid(view, rng, level, style, table, simsOverride) {
  const { legal } = view;
  const hard = level === 'hard';
  const opp = Math.max(1, view.players.filter((p) => !p.folded).length - 1);
  const pos = positionOf(view);
  const foldFreq0 = table && table.faced > 8 ? table.folds / table.faced : 0.35;
  const cfg = { ...LEVELS[level], ...(simsOverride ? { sims: simsOverride } : {}) };
  const tight = style.tight; const aggr = style.aggr;

  let eq; let sims = 0;
  if (view.board.length === 0) {
    // префлоп: диапазон по формуле Chen с поправкой на позицию, число оппонентов и стиль
    const score = chen(view.me.hole) + (pos - 0.5) * 3 - (opp - 1) * 0.6;
    const open = 7 + tight * 3 - (pos > 0.7 ? 1.5 : 0);
    const facing = legal.callAmount > view.blinds.bb;
    const strong = score >= (facing ? 11 - aggr * 1.5 : open + 3);
    const playable = score >= (facing ? open + 2 : open);
    if (legal.canCheck && !playable) return { type: 'check' };
    if (strong && rng() < 0.55 + aggr * 0.4) return { type: 'raise', amount: facing ? sizeBet(view, 0.9) : view.blinds.bb * (2.5 + rng() * 1 + (hard ? (pos < 0.4 ? 0.5 : 0) : 0)) };
    if (playable) {
      if (legal.canCheck) return rng() < 0.15 * aggr ? { type: 'raise', amount: view.blinds.bb * 3 } : { type: 'check' };
      const cheap = legal.callAmount <= view.blinds.bb * (facing ? 4 : 1.2);
      if (cheap || score >= open + 4) return { type: 'call' };
    }
    if (hard && !facing && pos > 0.8 && foldFreq0 > 0.5 && rng() < 0.12 * (1 + aggr)) return { type: 'raise', amount: view.blinds.bb * 2.5 }; // стил с баттона
    return { type: legal.canCheck ? 'check' : 'fold' };
  }

  const res = equity(view.me.hole, view.board, opp, rng, { sims: cfg.sims, budgetMs: Math.min(cfg.budgetMs, DECISION_BUDGET_MS - 20) });
  eq = res.equity; sims = res.sims;
  if (eq === null || sims < 60) eq = quickStrength(view); // не успели посчитать - запасная эвристика

  const wet = hard ? boardWetness(view.board) : 0;
  const need = potOdds(legal, view.pot);
  const foldFreq = hard && table && table.faced > 8 ? table.folds / table.faced : 0.35;
  const bluffRate = (hard ? 0.015 + aggr * 0.03 + Math.max(0, foldFreq - 0.5) * 0.8 : 0.03) * (legal.canCheck ? 1 : 0.4); // блефует тем чаще, чем чаще за столом фолдят
  const valueBar = 0.54 - aggr * 0.06 + tight * 0.03 + (opp - 1) * 0.03;

  if (legal.canCheck) {
    const cbet = hard && view.street === 'flop' && pos > 0.5 && eq > 0.42 && foldFreq0 > 0.52 && rng() < 0.45 + aggr * 0.2;
    if (eq > valueBar && rng() < 0.75 + aggr * 0.2) return { type: 'bet', amount: sizeBet(view, hard ? 0.5 + wet * 0.35 + (eq > 0.85 ? 0.2 : 0) : 0.55 + rng() * 0.2) };
    if (cbet) return { type: 'bet', amount: sizeBet(view, 0.4 + wet * 0.25) };
    if (eq < 0.35 && eq > 0.18 && rng() < bluffRate * 2) return { type: 'bet', amount: sizeBet(view, 0.6) }; // полублеф: есть шансы улучшиться
    return { type: 'check' };
  }

  // против ставки
  const margin = 0.03 + tight * 0.04 + (view.street === 'river' ? 0.03 : 0);
  if (eq > 0.85 || (eq > valueBar + 0.15 && rng() < 0.45 + aggr * 0.3)) {
    if (legal.canRaise) return { type: 'raise', amount: sizeBet(view, hard ? 0.75 + wet * 0.3 : 0.8) };
    return { type: 'call' };
  }
  if (eq >= need + margin) return { type: 'call' };
  if (legal.canRaise && eq > 0.2 && rng() < bluffRate * 0.5 && legal.callAmount < view.pot * 0.5) return { type: 'raise', amount: sizeBet(view, 0.9) }; // редкий блеф-рейз
  return { type: 'fold' };
}

const STYLES = {
  default: { tight: 0.5, aggr: 0.5 },
  tight_passive: { tight: 0.85, aggr: 0.2 },
  tight_aggressive: { tight: 0.8, aggr: 0.8 },
  loose_passive: { tight: 0.15, aggr: 0.2 },
  loose_aggressive: { tight: 0.2, aggr: 0.85 },
};

/**
 * @param {object} view - результат botView
 * @param {{ level?: 'easy'|'medium'|'hard', style?: string, rng?: () => number, table?: {folds:number, faced:number}, sims?: number }} opts  // sims - число симуляций (для тестов)
 * @returns {{ action: {type:string, amount?:number}, thinkMs: number }}
 */
function decide(view, { level = 'medium', style = 'default', rng = makeRng(), table = null, sims = 0 } = {}) {
  const started = Date.now();
  let action;
  try {
    action = level === 'easy' ? easy(view, rng) : solid(view, rng, level, STYLES[style] || STYLES.default, table, sims);
  } catch (err) {
    action = easy(view, rng); // любая ошибка расчёта - простая эвристика, ход всё равно будет сделан
  }
  if (Date.now() - started > DECISION_BUDGET_MS * 2) action = easy(view, rng);
  return { action: toLegal(action, view.legal, view), thinkMs: Date.now() - started };
}

/** Пауза «живого» игрока: 0.8-2.5 с, дольше для крупных решений (ТЗ 7.3). */
function humanDelayMs(view, action, rng = Math.random) {
  const big = action.type === 'allin' || (action.amount && action.amount > view.pot * 0.8) || view.legal.callAmount > view.pot * 0.5;
  return Math.round(800 + rng() * 900 + (big ? 500 + rng() * 300 : 0));
}

const BOT_NAMES = ['Макс', 'Алиса', 'Виктор', 'Ника', 'Лёша', 'Тони', 'Рита', 'Глеб', 'Мила', 'Артём'];
const BOT_STYLES = ['tight_passive', 'tight_aggressive', 'loose_passive', 'loose_aggressive', 'default'];

module.exports = { decide, botView, makeRng, equity, chen, quickStrength, positionOf, boardWetness, humanDelayMs, BOT_NAMES, BOT_STYLES, STYLES, DECISION_BUDGET_MS };
