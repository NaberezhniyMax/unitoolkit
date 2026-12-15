/* Дурак подкидной, 36 карт. Чистая логика без сети и таймеров: состояние - обычный объект,
   действия применяются функцией apply(), которая бросает RuleError на любое нарушение правил.

   Правила:
   - раздаётся по 6 карт, козырь - нижняя карта колоды (открыта), ходит владелец младшего козыря;
   - атакующий кладёт карту, защитник бьёт старшей картой той же масти или козырем (козырь козырем - старшим);
   - подкидывать можно карты тех рангов, что уже лежат на столе; их число не больше 6 и не больше
     числа карт на руках у защитника в начале хода;
   - защитник может взять: стол забирается, а остальные игроки ещё могут подкинуть;
   - все отбито и подкидывать больше нечем / не хотят - "бито", карты уходят в отбой, защитник ходит следующим;
   - добор до 6: сначала атакующий, затем остальные по кругу, защитник последним;
   - когда колода кончилась, игрок без карт выходит из игры; последний оставшийся с картами - дурак. */

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = [6, 7, 8, 9, 10, 11, 12, 13, 14];
const RANK_LABEL = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const HAND_SIZE = 6;
const MAX_TABLE = 6;
const MAX_BOUTS = 250;

class RuleError extends Error {}

const cardId = (c) => `${c.r}${c.s}`;
const label = (c) => `${RANK_LABEL[c.r] || c.r}${c.s}`;

function shuffle(deck, rng) {
  const a = deck.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function fullDeck() {
  const deck = [];
  SUITS.forEach((s) => RANKS.forEach((r) => deck.push({ r, s })));
  return deck;
}

/** Побьёт ли защищающаяся карта атакующую. */
function beats(att, def, trump) {
  if (def.s === att.s) return def.r > att.r;
  return def.s === trump && att.s !== trump;
}

const active = (g) => g.players.map((p, i) => (p.out ? -1 : i)).filter((i) => i >= 0);
function nextActive(g, from) {
  const n = g.players.length;
  for (let k = 1; k <= n; k += 1) {
    const i = (from + k) % n;
    if (!g.players[i].out) return i;
  }
  return from;
}

/** @param {string[]} ids идентификаторы игроков в порядке рассадки */
function createGame(ids, rng = Math.random) {
  if (ids.length < 2 || ids.length > 4) throw new RuleError('Играть можно вдвоём, втроём или вчетвером.');
  const deck = shuffle(fullDeck(), rng); // deck[0] - нижняя карта (козырь), добор - с конца
  const players = ids.map((id) => ({ id, hand: [], out: false }));
  for (let r = 0; r < HAND_SIZE; r += 1) players.forEach((p) => p.hand.push(deck.pop()));
  const trumpCard = deck[0];
  const trump = trumpCard.s;

  // первым ходит тот, у кого младший козырь (иначе - случайный игрок)
  let attacker = Math.floor(rng() * players.length);
  let lowest = Infinity;
  players.forEach((p, i) => p.hand.forEach((c) => { if (c.s === trump && c.r < lowest) { lowest = c.r; attacker = i; } }));

  const g = {
    players, deck, trump, trumpCard, discard: 0, table: [], attacker, defender: 0,
    limit: 0, taking: false, passed: [], finished: false, loser: null, bout: 1, lastEvent: null,
  };
  g.defender = nextActive(g, attacker);
  g.limit = Math.min(MAX_TABLE, g.players[g.defender].hand.length);
  return g;
}

const unbeaten = (g) => g.table.filter((t) => !t.defense);
const tableRanks = (g) => new Set(g.table.flatMap((t) => (t.defense ? [t.attack.r, t.defense.r] : [t.attack.r])));
const attackersOf = (g) => active(g).filter((i) => i !== g.defender);

/** Какие карты игрок idx может сейчас выложить как атаку / подкидывание. */
function throwable(g, idx) {
  if (g.finished || g.players[idx].out || idx === g.defender) return [];
  const hand = g.players[idx].hand;
  if (!g.table.length) return idx === g.attacker ? hand.slice() : [];
  if (g.table.length >= g.limit) return [];
  const ranks = tableRanks(g);
  return hand.filter((c) => ranks.has(c.r));
}

/** Игрок отыграл своё: нечем подкинуть или нажал "пас" (на столе при этом уже есть карты). */
const isDone = (g, idx) => g.passed.includes(idx) || throwable(g, idx).length === 0;

function canDefend(g, card, target) {
  const t = g.table[target];
  return Boolean(t) && !t.defense && beats(t.attack, card, g.trump);
}

/** Кто сейчас должен/может ходить: список индексов игроков. */
function actors(g) {
  if (g.finished) return [];
  if (!g.table.length) return [g.attacker];
  const list = []; // защитнику - приоритет: он стоит первым
  if (!g.taking && unbeaten(g).length) list.push(g.defender);
  attackersOf(g).forEach((i) => { if (!g.passed.includes(i) && throwable(g, i).length) list.push(i); });
  return list;
}

function refill(g) {
  // добор: атакующий первым, защитник последним
  const order = [];
  let i = g.attacker;
  for (let k = 0; k < g.players.length; k += 1) { if (!g.players[i].out && i !== g.defender) order.push(i); i = (i + 1) % g.players.length; }
  if (!g.players[g.defender].out) order.push(g.defender);
  order.forEach((idx) => {
    const p = g.players[idx];
    while (p.hand.length < HAND_SIZE && g.deck.length) p.hand.push(g.deck.pop());
  });
}

function checkOut(g) {
  if (g.deck.length) return;
  g.players.forEach((p) => { if (!p.out && !p.hand.length) p.out = true; });
  const left = active(g);
  if (left.length <= 1) {
    g.finished = true;
    g.loser = left.length === 1 ? g.players[left[0]].id : null; // null - ничья
  }
}

function startBout(g, attacker) {
  g.table = [];
  g.taking = false;
  g.passed = [];
  g.attacker = attacker;
  g.defender = nextActive(g, attacker);
  g.limit = Math.min(MAX_TABLE, g.players[g.defender].hand.length);
  g.bout += 1;
  // Страховка от бесконечного круга, когда карты ходят по рукам и никто не может отбиться: ничья.
  if (g.bout > MAX_BOUTS) { g.finished = true; g.loser = null; g.table = []; }
}

function endBout(g, defenderTook) {
  const prevDefender = g.defender;
  if (defenderTook) {
    g.players[prevDefender].hand.push(...g.table.flatMap((t) => (t.defense ? [t.attack, t.defense] : [t.attack])));
  } else {
    g.discard += g.table.length * 2;
  }
  refill(g);
  checkOut(g);
  if (g.finished) { g.table = []; return; }
  // следующим атакует защитник (если отбился), иначе - игрок после защитника
  const next = defenderTook ? nextActive(g, prevDefender) : (g.players[prevDefender].out ? nextActive(g, prevDefender) : prevDefender);
  startBout(g, next);
}

function maybeFinishBout(g) {
  if (g.finished || !g.table.length) return;
  const open = unbeaten(g).length;
  if (g.taking) {
    if (attackersOf(g).every((i) => isDone(g, i))) endBout(g, true);
    return;
  }
  if (open === 0 && attackersOf(g).every((i) => isDone(g, i))) endBout(g, false);
}

const findCard = (hand, id) => hand.findIndex((c) => cardId(c) === id);

/**
 * @param {object} g состояние
 * @param {number} idx индекс игрока
 * @param {{type: 'attack'|'defend'|'take'|'pass', card?: string, target?: number}} action
 */
function apply(g, idx, action) {
  if (g.finished) throw new RuleError('Игра окончена.');
  const me = g.players[idx];
  if (!me || me.out) throw new RuleError('Вы уже вышли из игры.');

  switch (action?.type) {
    case 'attack': {
      const at = findCard(me.hand, action.card);
      if (at < 0) throw new RuleError('У вас нет такой карты.');
      const card = me.hand[at];
      if (idx === g.defender) throw new RuleError('Защитник не подкидывает.');
      if (!g.table.length) {
        if (idx !== g.attacker) throw new RuleError('Сейчас ходит другой игрок.');
      } else {
        if (g.table.length >= g.limit) throw new RuleError('Больше карт подкинуть нельзя.');
        if (!tableRanks(g).has(card.r)) throw new RuleError('Подкидывать можно только карты тех же достоинств, что на столе.');
      }
      me.hand.splice(at, 1);
      g.table.push({ attack: card, defense: null });
      g.passed = []; // новая карта - все снова могут подкидывать
      g.lastEvent = { type: 'attack', by: idx, card: label(card) };
      checkOutHandEmptyDuringBout(g);
      break;
    }
    case 'defend': {
      if (idx !== g.defender) throw new RuleError('Сейчас вы не защищаетесь.');
      if (g.taking) throw new RuleError('Вы уже решили взять карты.');
      const at = findCard(me.hand, action.card);
      if (at < 0) throw new RuleError('У вас нет такой карты.');
      const target = Number(action.target);
      if (!Number.isInteger(target) || !g.table[target]) throw new RuleError('Выберите карту, которую бьёте.');
      const card = me.hand[at];
      if (!canDefend(g, card, target)) throw new RuleError('Этой картой не побить.');
      me.hand.splice(at, 1);
      g.table[target].defense = card;
      g.passed = [];
      g.lastEvent = { type: 'defend', by: idx, card: label(card) };
      break;
    }
    case 'take': {
      if (idx !== g.defender) throw new RuleError('Брать карты может только защитник.');
      if (!unbeaten(g).length) throw new RuleError('Всё уже отбито.');
      g.taking = true;
      g.passed = [];
      g.lastEvent = { type: 'take', by: idx };
      break;
    }
    case 'pass': {
      if (idx === g.defender) throw new RuleError('Защитник берёт или отбивается.');
      if (!g.table.length) throw new RuleError('Сначала нужно сходить.');
      if (!g.taking && unbeaten(g).length) throw new RuleError('Дождитесь, пока защитник отобьётся или возьмёт.');
      if (!g.passed.includes(idx)) g.passed.push(idx);
      g.lastEvent = { type: 'pass', by: idx };
      break;
    }
    default:
      throw new RuleError('Неизвестное действие.');
  }
  maybeFinishBout(g);
  return g;
}

// Когда колода закончилась и последняя карта ушла на стол - игрок формально ещё в игре до конца хода.
function checkOutHandEmptyDuringBout() { /* выход из игры фиксируется только по окончании хода (checkOut в endBout) */ }

/** Автоход по истечении времени: защитник берёт, ведущий кладёт младшую карту, остальные пасуют. */
function autoMove(g, idx) {
  if (g.finished) return null;
  if (idx === g.defender) {
    if (unbeaten(g).length && !g.taking) return { type: 'take' };
    return null;
  }
  if (!g.table.length) {
    if (idx !== g.attacker) return null;
    const hand = g.players[idx].hand.slice().sort((a, b) => weight(a, g.trump) - weight(b, g.trump));
    return hand.length ? { type: 'attack', card: cardId(hand[0]) } : null;
  }
  // пока защитник не ответил, остальным остаётся ждать (подкидывать необязательно)
  if (!g.taking && unbeaten(g).length) return null;
  return { type: 'pass' };
}

const weight = (c, trump) => c.r + (c.s === trump ? 20 : 0);

/** Решение бота. Возвращает действие или null, если ходить ему сейчас нечего. */
function botMove(g, idx, rng = Math.random) {
  if (g.finished) return null;
  const me = g.players[idx];
  const byWeight = (a, b) => weight(a, g.trump) - weight(b, g.trump);

  if (idx === g.defender) {
    if (g.taking) return null;
    const open = g.table.map((t, i) => ({ t, i })).filter(({ t }) => !t.defense);
    if (!open.length) return null;
    // отбиваем по очереди младшей подходящей картой; если нечем или слишком дорого - берём
    const used = new Set();
    let trumpsSpent = 0;
    let plan = null;
    for (const { t, i } of open) {
      const options = me.hand.filter((c) => !used.has(cardId(c)) && beats(t.attack, c, g.trump)).sort(byWeight);
      if (!options.length) { plan = null; break; }
      if (!plan) plan = { card: options[0], target: i };
      used.add(cardId(options[0]));
      if (options[0].s === g.trump) trumpsSpent += 1;
    }
    const allBeatable = open.every(({ t }) => me.hand.some((c) => beats(t.attack, c, g.trump)));
    if (!plan || !allBeatable) return { type: 'take' };
    // не тратим козыри на мелочь, пока колода большая и стол невелик
    const pricey = trumpsSpent > 0 && g.deck.length > 6 && g.table.length >= 3 && rng() < 0.6;
    if (pricey) return { type: 'take' };
    return { type: 'defend', card: cardId(plan.card), target: plan.target };
  }
  
  const options = throwable(g, idx);
  if (!g.table.length) {
    if (idx !== g.attacker || !options.length) return null;
    // ведём младшей некозырной картой, парные ранги выгоднее
    const counts = {};
    options.forEach((c) => { counts[c.r] = (counts[c.r] || 0) + 1; });
    const sorted = options.slice().sort((a, b) => (weight(a, g.trump) - weight(b, g.trump)) || (counts[b.r] - counts[a.r]));
    return { type: 'attack', card: cardId(sorted[0]) };
  }
  if (g.passed.includes(idx) || !options.length) return null;
  if (!g.taking && unbeaten(g).length) return null; // ждём ответа защитника
  const defenderSmall = g.players[g.defender].hand.length <= 2;
  const cheap = options.filter((c) => c.s !== g.trump && (c.r <= 10 || defenderSmall)).sort(byWeight);
  const pick = g.taking ? options.filter((c) => c.s !== g.trump || g.deck.length === 0).sort(byWeight) : cheap;
  if (pick.length && rng() < (g.taking ? 0.85 : 0.7)) return { type: 'attack', card: cardId(pick[0]) };
  return { type: 'pass' };
}

/** Что видит конкретный игрок: чужие карты скрыты. */
function viewFor(g, idx) {
  const me = g.players[idx];
  const legalAttack = idx >= 0 ? throwable(g, idx).map(cardId) : [];
  const defend = {};
  if (idx === g.defender && !g.taking && !g.finished) {
    me.hand.forEach((c) => {
      const targets = g.table.map((t, i) => (!t.defense && beats(t.attack, c, g.trump) ? i : -1)).filter((i) => i >= 0);
      if (targets.length) defend[cardId(c)] = targets;
    });
  }
  const open = unbeaten(g).length;
  return {
    trump: g.trump,
    trumpCard: g.trumpCard ? { r: g.trumpCard.r, s: g.trumpCard.s } : null,
    deckCount: g.deck.length,
    discardCount: g.discard,
    bout: g.bout,
    limit: g.limit,
    taking: g.taking,
    attacker: g.attacker,
    defender: g.defender,
    hand: me ? me.hand.map((c) => ({ r: c.r, s: c.s, id: cardId(c) })) : [],
    table: g.table.map((t) => ({
      attack: { r: t.attack.r, s: t.attack.s },
      defense: t.defense ? { r: t.defense.r, s: t.defense.s } : null,
    })),
    players: g.players.map((p, i) => ({ handCount: p.hand.length, out: p.out, passed: g.passed.includes(i), attacker: i === g.attacker, defender: i === g.defender })),
    legal: {
      attack: legalAttack,
      defend,
      canTake: idx === g.defender && !g.taking && open > 0 && !g.finished,
      canPass: idx !== g.defender && !g.finished && g.table.length > 0 && (g.taking || open === 0) && !g.passed.includes(idx) && !me?.out,
    },
    finished: g.finished,
    loserId: g.loser,
    lastEvent: g.lastEvent,
  };
}

module.exports = { createGame, apply, autoMove, botMove, viewFor, actors, throwable, beats, cardId, RuleError, HAND_SIZE, MAX_TABLE };
