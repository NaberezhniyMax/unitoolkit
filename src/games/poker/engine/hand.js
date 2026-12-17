const { evaluate, nameOf, bestFive } = require('./evaluator');
const { refundUncalled, buildPots, distribute } = require('./pots');

// Автомат одной раздачи No-Limit Hold'em. Чистая логика: ни БД, ни сети, ни случайности (колода приходит снаружи).
//   startHand({...})        -> { state, events }
//   applyAction(state, a)   -> { state, events }   (state не мутируется; applyActionMut - быстрый вариант для симуляций)
// Состояние - обычный JSON (сериализуется целиком). Места - числа; игроки раздачи хранятся в state.players в порядке мест.

class RuleError extends Error {}

const STREETS = ['preflop', 'flop', 'turn', 'river'];

const playerOf = (st, seat) => st.players.find((p) => p.seat === seat);
const liveOf = (st) => st.players.filter((p) => !p.folded);

/** Места по кругу, начиная со следующего за seat. */
function orderAfter(st, seat) {
  const seats = st.players.map((p) => p.seat);
  const i = seats.indexOf(seat);
  return [...seats.slice(i + 1), ...seats.slice(0, i + 1)];
}

/**
 * @param {{ handId: string, handNo: number, players: {seat:number, id:string, stack:number, sittingOut?:boolean}[],
 *           button: number, blinds: {sb:number, bb:number}, deck: number[] }} p
 */
function startHand({ handId, handNo, players, button, blinds, deck }) {
  const inHand = players.filter((p) => p.stack > 0 && !p.sittingOut).sort((a, b) => a.seat - b.seat);
  if (inHand.length < 2) throw new RuleError('Для раздачи нужно минимум два игрока с фишками.');
  if (deck.length !== 52) throw new RuleError('Колода должна содержать 52 карты.');

  const st = {
    handId, handNo, blinds: { ...blinds }, street: 'preflop', board: [], deck: deck.slice(), burned: [],
    button: null, sbSeat: null, bbSeat: null, toAct: null, currentBet: 0, lastRaiseSize: blinds.bb,
    players: inHand.map((p) => ({
      seat: p.seat, id: p.id, stack: p.stack, startStack: p.stack, bet: 0, total: 0,
      folded: false, allIn: false, hole: [], acted: false, raiseLocked: false,
    })),
    log: [], result: null, done: false, showdown: false,
  };
  const events = [];

  // баттон: заданное место либо ближайшее следующее участвующее
  const seats = st.players.map((p) => p.seat);
  st.button = seats.includes(button) ? button : (seats.find((s) => s > button) ?? seats[0]);

  const after = orderAfter(st, st.button);
  if (seats.length === 2) { st.sbSeat = st.button; st.bbSeat = after[0]; } else { st.sbSeat = after[0]; st.bbSeat = after[1]; }

  events.push({ type: 'hand_start', handId, handNo, button: st.button, sb: st.sbSeat, bb: st.bbSeat, seats: st.players.map((p) => ({ seat: p.seat, id: p.id, stack: p.stack })) });

  const post = (seat, amount, kind) => {
    const p = playerOf(st, seat);
    const pay = Math.min(amount, p.stack);
    p.stack -= pay; p.bet += pay; p.total += pay;
    if (p.stack === 0) p.allIn = true;
    events.push({ type: 'blind', seat, kind, amount: pay, allIn: p.allIn });
  };
  post(st.sbSeat, blinds.sb, 'sb');
  post(st.bbSeat, blinds.bb, 'bb');
  st.currentBet = Math.max(...st.players.map((p) => p.bet));

  // раздача по одной карте, начиная слева от баттона
  const dealOrder = after.filter((s) => seats.includes(s));
  for (let round = 0; round < 2; round += 1) dealOrder.forEach((s) => playerOf(st, s).hole.push(st.deck.pop()));
  events.push({ type: 'deal', order: dealOrder });

  // первым ходит: heads-up - баттон (он же SB), иначе игрок слева от BB
  const first = seats.length === 2 ? st.button : orderAfter(st, st.bbSeat)[0];
  st.toAct = nextActor(st, first, true);
  advanceIfDone(st, events);
  return { state: st, events };
}

/** Следующий, кто должен ходить, начиная с seat (включительно, если include). null - ходить некому. */
function nextActor(st, seat, include = false) {
  const order = include ? [seat, ...orderAfter(st, seat)] : orderAfter(st, seat);
  for (const s of order) {
    const p = playerOf(st, s);
    if (p && !p.folded && !p.allIn && (!p.acted || p.bet < st.currentBet)) return s;
  }
  return null;
}

/** Круг торгов завершён? */
function roundComplete(st) {
  const live = liveOf(st);
  if (live.length <= 1) return true;
  const actionable = live.filter((p) => !p.allIn);
  if (actionable.length === 0) return true;
  if (actionable.length === 1 && actionable[0].bet >= st.currentBet) return true; // остальные all-in, отвечать некому
  return actionable.every((p) => p.acted && p.bet === st.currentBet);
}

function legalActions(st, seat) {
  const p = playerOf(st, seat);
  if (!p || st.done || st.toAct !== seat) return null;
  const maxTo = p.bet + p.stack;
  const toCall = Math.max(0, st.currentBet - p.bet);
  const canRaiseNow = !p.raiseLocked && maxTo > st.currentBet;
  const opening = st.currentBet === 0;
  const minTo = opening ? Math.min(st.blinds.bb, maxTo) : Math.min(st.currentBet + st.lastRaiseSize, maxTo);
  return {
    toAct: seat,
    canFold: true,
    canCheck: toCall === 0,
    canCall: toCall > 0,
    callAmount: Math.min(toCall, p.stack),
    canBet: opening && canRaiseNow,
    canRaise: !opening && canRaiseNow,
    minTo, maxTo,
    canAllIn: p.stack > 0 && (toCall >= p.stack || canRaiseNow),
    pot: potSize(st),
    currentBet: st.currentBet, bet: p.bet, stack: p.stack,
  };
}

const potSize = (st) => st.players.reduce((s, p) => s + p.total, 0);

function applyActionMut(st, action) {
  if (st.done) throw new RuleError('Раздача уже окончена.');
  const events = [];
  const p = playerOf(st, action.seat);
  if (!p) throw new RuleError('Игрок не участвует в раздаче.');
  if (st.toAct !== p.seat) throw new RuleError('Сейчас не ваш ход.');

  const type = action.type;
  const toCall = Math.max(0, st.currentBet - p.bet);
  const maxTo = p.bet + p.stack;
  const put = (to) => { const chips = to - p.bet; p.stack -= chips; p.bet = to; p.total += chips; if (p.stack === 0) p.allIn = true; return chips; };
  const record = (extra) => { const e = { type: 'action', seat: p.seat, action: type, ...extra }; events.push(e); st.log.push({ street: st.street, seat: p.seat, action: type, amount: extra.chips || 0, to: extra.to ?? p.bet }); };

  if (type === 'fold') {
    p.folded = true;
    record({ chips: 0 });
  } else if (type === 'check') {
    if (toCall > 0) throw new RuleError('Нельзя сделать чек: есть ставка, нужно уравнять или сбросить.');
    p.acted = true;
    record({ chips: 0 });
  } else if (type === 'call') {
    if (toCall === 0) throw new RuleError('Нечего уравнивать: можно сделать чек.');
    const chips = put(p.bet + Math.min(toCall, p.stack));
    p.acted = true;
    record({ chips, to: p.bet, allIn: p.allIn });
  } else if (type === 'bet' || type === 'raise' || type === 'allin') {
    let to;
    if (type === 'allin') to = maxTo;
    else {
      to = Number(action.amount);
      if (!Number.isInteger(to)) throw new RuleError('Сумма ставки должна быть целым числом.');
    }
    if (type === 'bet' && st.currentBet !== 0) throw new RuleError('Ставка уже есть: используйте рейз.');
    if (type === 'raise' && st.currentBet === 0) throw new RuleError('Ставок ещё не было: используйте бет.');
    if (to > maxTo) throw new RuleError('Недостаточно фишек.');
    if (to <= p.bet) throw new RuleError('Ставка должна быть больше вашей текущей.');

    if (to <= st.currentBet) {
      // all-in на сумму не выше текущей ставки - это колл
      if (to !== maxTo) throw new RuleError('Ставка должна быть не меньше текущей ставки стола.');
      const chips = put(to);
      p.acted = true;
      record({ action: 'call', chips, to: p.bet, allIn: p.allIn });
      events[events.length - 1].action = 'call';
    } else {
      if (p.raiseLocked) throw new RuleError('Рейз недоступен: торговля не открыта заново после неполного all-in. Можно уравнять или сбросить.');
      const raiseSize = to - st.currentBet;
      const full = raiseSize >= (st.currentBet === 0 ? st.blinds.bb : st.lastRaiseSize);
      if (!full && to !== maxTo) {
        throw new RuleError(st.currentBet === 0 ? `Минимальная ставка - ${st.blinds.bb}.` : `Минимальный рейз - до ${st.currentBet + st.lastRaiseSize}.`);
      }
      const chips = put(to);
      st.players.forEach((o) => {
        if (o === p || o.folded || o.allIn) return;
        if (full) { o.acted = false; o.raiseLocked = false; } else { if (o.acted) o.raiseLocked = true; o.acted = false; }
      });
      if (full) st.lastRaiseSize = raiseSize;
      st.currentBet = to;
      p.acted = true;
      record({ action: type === 'allin' ? 'allin' : type, chips, to, allIn: p.allIn, full });
    }
  } else {
    throw new RuleError('Неизвестное действие.');
  }

  if (liveOf(st).length === 1) { finishByFold(st, events); return events; }
  if (roundComplete(st)) { st.toAct = null; advanceIfDone(st, events); return events; }
  st.toAct = nextActor(st, p.seat);
  if (st.toAct === null) advanceIfDone(st, events);
  else events.push({ type: 'turn', seat: st.toAct });
  return events;
}

/** После завершения круга: собрать ставки, открыть следующую улицу или вскрыться; повторять, пока есть кому ходить. */
function advanceIfDone(st, events) {
  for (;;) {
    if (st.done) return;
    if (liveOf(st).length === 1) { finishByFold(st, events); return; }
    if (st.toAct !== null && !roundComplete(st)) { events.push({ type: 'turn', seat: st.toAct }); return; }
    if (!roundComplete(st)) { st.toAct = nextActor(st, st.button); if (st.toAct !== null) { events.push({ type: 'turn', seat: st.toAct }); return; } }

    // круг завершён
    const actionable = liveOf(st).filter((p) => !p.allIn);
    const runout = actionable.length <= 1 && st.street !== 'river';
    st.players.forEach((p) => { p.bet = 0; p.acted = false; p.raiseLocked = false; });
    st.currentBet = 0;
    st.lastRaiseSize = st.blinds.bb;
    st.toAct = null;

    if (st.street === 'river') { showdown(st, events); return; }

    st.burned.push(st.deck.pop());
    const n = st.street === 'preflop' ? 3 : 1;
    const cards = [];
    for (let i = 0; i < n; i += 1) cards.push(st.deck.pop());
    st.board.push(...cards);
    st.street = STREETS[STREETS.indexOf(st.street) + 1];
    events.push({ type: 'street', street: st.street, cards, runout });

    if (runout) { // торговли нет: все (кроме максимум одного) в all-in - карты открываются сами
      if (!st.showdown) { st.showdown = true; events.push({ type: 'reveal', seats: liveOf(st).map((p) => p.seat) }); }
      continue;
    }
    st.toAct = nextActor(st, st.button);
    if (st.toAct !== null) { events.push({ type: 'turn', seat: st.toAct }); return; }
  }
}

function finishByFold(st, events) {
  const winner = liveOf(st)[0];
  const total = potSize(st);
  winner.stack += total;
  st.players.forEach((p) => { p.bet = 0; });
  st.result = {
    showdown: false, uncalled: null, pots: [{ amount: total, eligible: [winner.seat], winners: [winner.seat], share: total, odd: 0 }],
    payouts: { [winner.seat]: total }, hands: {},
  };
  st.done = true; st.street = 'done'; st.toAct = null;
  events.push({ type: 'payout', result: st.result });
}

function showdown(st, events) {
  st.showdown = true;
  const live = liveOf(st);
  const rows = st.players.map((p) => ({ seat: p.seat, total: p.total, folded: p.folded }));
  const { refund, totals } = refundUncalled(rows);
  if (refund) playerOf(st, refund.seat).stack += refund.amount;

  const pots = buildPots(rows.map((r) => ({ ...r, total: totals.get(r.seat) })));
  const scores = new Map();
  const hands = {};
  live.forEach((p) => {
    const cards = [...p.hole, ...st.board];
    const score = evaluate(cards);
    scores.set(p.seat, score);
    hands[p.seat] = { score, name: nameOf(score), best: bestFive(cards), hole: p.hole.slice() };
  });
  const order = orderAfter(st, st.button);
  const { pots: detail, payouts } = distribute(pots, scores, order);
  const payoutObj = {};
  payouts.forEach((amount, seat) => { playerOf(st, seat).stack += amount; payoutObj[seat] = amount; });

  st.players.forEach((p) => { p.bet = 0; });
  st.result = { showdown: true, uncalled: refund, pots: detail, payouts: payoutObj, hands };
  st.done = true; st.street = 'done'; st.toAct = null;
  events.push({ type: 'showdown', hands });
  events.push({ type: 'payout', result: st.result });
}

/** Инвариант сохранения фишек: стеки + вложения = стартовые стеки (после раздачи вложений нет). */
function checkInvariant(st) {
  const before = st.players.reduce((s, p) => s + p.startStack, 0);
  const after = st.players.reduce((s, p) => s + p.stack + (st.done ? 0 : p.total), 0);
  return { ok: before === after, before, after };
}

function applyActionMutating(st, action) { return { state: st, events: applyActionMut(st, action) }; }
function applyAction(state, action) {
  const st = structuredClone(state);
  return { state: st, events: applyActionMut(st, action) };
}

module.exports = { startHand, applyAction, applyActionMut: applyActionMutating, legalActions, checkInvariant, potSize, RuleError, orderAfter, playerOf, liveOf };
