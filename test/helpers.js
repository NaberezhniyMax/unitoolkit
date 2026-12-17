const { startHand, applyAction, applyActionMut, legalActions, checkInvariant, orderAfter } = require('../src/games/poker/engine/hand');
const { strToCard, seededRandomInt, shuffledDeck } = require('../src/games/poker/engine/deck');

const c = (s) => strToCard(s);
const cards = (str) => str.trim().split(/\s+/).map(c);

/**
 * Колода под заданные карты: holes = { seat: 'As Kd' }, board = 'Ah 7c 2d 9s Jd'. Остальные карты - произвольные.
 * Порядок снятия повторяет движок: две карты по кругу от SB, сожжённая, флоп, сожжённая, тёрн, сожжённая, ривер.
 */
function stackedDeck({ players, button, holes, board }) {
  const seats = players.map((p) => p.seat).sort((a, b) => a - b);
  const i = seats.indexOf(button);
  const order = [...seats.slice(i + 1), ...seats.slice(0, i + 1)];
  const h = (seat) => cards(holes[seat]);
  const seq = [];
  [0, 1].forEach((k) => order.forEach((s) => seq.push(h(s)[k])));
  const b = cards(board);
  const used = new Set([...seq, ...b]);
  const spare = Array.from({ length: 52 }, (_, n) => n).filter((n) => !used.has(n));
  seq.push(spare.pop(), b[0], b[1], b[2], spare.pop(), b[3], spare.pop(), b[4]);
  const rest = Array.from({ length: 52 }, (_, n) => n).filter((n) => !seq.includes(n));
  return [...rest, ...seq.slice().reverse()];
}

function newHand({ stacks, button = 0, blinds = { sb: 10, bb: 20 }, holes, board, seed = 1 }) {
  const players = stacks.map((stack, seat) => ({ seat, id: `p${seat}`, stack }));
  const deck = holes ? stackedDeck({ players, button, holes, board }) : shuffledDeck(seededRandomInt(seed));
  return startHand({ handId: 'h1', handNo: 1, players, button, blinds, deck });
}

/** Выполнить серию действий [[seat, type, amount?], ...] на состоянии. Возвращает { state, events }. */
function play(state, actions) {
  let st = state;
  const events = [];
  actions.forEach(([seat, type, amount]) => {
    const r = applyAction(st, { seat, type, amount });
    st = r.state;
    events.push(...r.events);
  });
  return { state: st, events };
}

const stackOf = (st, seat) => st.players.find((p) => p.seat === seat).stack;

module.exports = { c, cards, stackedDeck, newHand, play, stackOf, applyAction, applyActionMut, legalActions, checkInvariant, orderAfter, startHand };
