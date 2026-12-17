const { rankOf, suitOf } = require('./deck');

// Оценка руки: из 5-7 карт получаем число - чем больше, тем сильнее комбинация.
//   score = категория * 13^5 + кикеры (по 13-ричным цифрам от старшего к младшему)
// Категории: 0 старшая карта, 1 пара, 2 две пары, 3 тройка, 4 стрит, 5 флеш, 6 фулл-хаус, 7 каре, 8 стрит-флеш (A-high = флеш-рояль).
// Стрит: A-2-3-4-5 допустим (старшая карта - пятёрка), 10-J-Q-K-A старший, Q-K-A-2-3 не стрит.
const CATEGORY = { HIGH: 0, PAIR: 1, TWO_PAIR: 2, TRIPS: 3, STRAIGHT: 4, FLUSH: 5, FULL_HOUSE: 6, QUADS: 7, STRAIGHT_FLUSH: 8 };
const BASE = 13 ** 5;

const pack = (category, kickers) => {
  let v = 0;
  for (let i = 0; i < 5; i += 1) v = v * 13 + (kickers[i] || 0);
  return category * BASE + v;
};

/** Старшая карта стрита по маске рангов (бит r = ранг r) или -1. Колесо A-2-3-4-5 даёт 3 (пятёрка). */
function straightHigh(mask) {
  for (let high = 12; high >= 4; high -= 1) {
    const need = 0b11111 << (high - 4);
    if ((mask & need) === need) return high;
  }
  if ((mask & 0b1000000001111) === 0b1000000001111) return 3; // A + 2,3,4,5
  return -1;
}

/** @param {number[]} cards 5..7 карт @returns {number} */
function evaluate(cards) {
  const counts = new Array(13).fill(0);
  const suitCount = [0, 0, 0, 0];
  const suitMask = [0, 0, 0, 0];
  let mask = 0;
  for (let i = 0; i < cards.length; i += 1) {
    const r = rankOf(cards[i]);
    const s = suitOf(cards[i]);
    counts[r] += 1;
    suitCount[s] += 1;
    suitMask[s] |= 1 << r;
    mask |= 1 << r;
  }

  let flushSuit = -1;
  for (let s = 0; s < 4; s += 1) if (suitCount[s] >= 5) flushSuit = s;

  if (flushSuit >= 0) {
    const sf = straightHigh(suitMask[flushSuit]);
    if (sf >= 0) return pack(CATEGORY.STRAIGHT_FLUSH, [sf]);
  }

  // группы по количеству одинаковых рангов, от старшего ранга к младшему
  let quad = -1; const trips = []; const pairs = []; const singles = [];
  for (let r = 12; r >= 0; r -= 1) {
    const n = counts[r];
    if (n === 4) quad = r;
    else if (n === 3) trips.push(r);
    else if (n === 2) pairs.push(r);
    else if (n === 1) singles.push(r);
  }

  if (quad >= 0) {
    const rest = [...trips, ...pairs, ...singles].sort((a, b) => b - a);
    return pack(CATEGORY.QUADS, [quad, rest[0]]);
  }
  if (trips.length && (trips.length > 1 || pairs.length)) {
    const pairRank = Math.max(trips[1] ?? -1, pairs[0] ?? -1); // вторая тройка тоже может быть «парой» фулл-хауса
    return pack(CATEGORY.FULL_HOUSE, [trips[0], pairRank]);
  }
  if (flushSuit >= 0) {
    const top = [];
    for (let r = 12; r >= 0 && top.length < 5; r -= 1) if (suitMask[flushSuit] & (1 << r)) top.push(r);
    return pack(CATEGORY.FLUSH, top);
  }
  const st = straightHigh(mask);
  if (st >= 0) return pack(CATEGORY.STRAIGHT, [st]);
  if (trips.length) {
    const kick = [...pairs, ...singles].sort((a, b) => b - a).slice(0, 2);
    return pack(CATEGORY.TRIPS, [trips[0], ...kick]);
  }
  if (pairs.length >= 2) {
    const kick = [...pairs.slice(2), ...singles].sort((a, b) => b - a)[0];
    return pack(CATEGORY.TWO_PAIR, [pairs[0], pairs[1], kick]);
  }
  if (pairs.length === 1) return pack(CATEGORY.PAIR, [pairs[0], ...singles.slice(0, 3)]);
  return pack(CATEGORY.HIGH, singles.slice(0, 5));
}

const categoryOf = (score) => Math.floor(score / BASE);
const isRoyal = (score) => score === pack(CATEGORY.STRAIGHT_FLUSH, [12]);

/** Название комбинации - ключ для перевода: royal_flush, straight_flush, quads, full_house, flush, straight, trips, two_pair, pair, high_card. */
function nameOf(score) {
  if (isRoyal(score)) return 'royal_flush';
  return ['high_card', 'pair', 'two_pair', 'trips', 'straight', 'flush', 'full_house', 'quads', 'straight_flush'][categoryOf(score)];
}

/** Лучшая пятёрка из 5-7 карт (для подсветки выигрышной комбинации). */
function bestFive(cards) {
  if (cards.length <= 5) return cards.slice();
  const target = evaluate(cards);
  const n = cards.length;
  for (let a = 0; a < n - 4; a += 1) {
    for (let b = a + 1; b < n - 3; b += 1) {
      for (let c = b + 1; c < n - 2; c += 1) {
        for (let d = c + 1; d < n - 1; d += 1) {
          for (let e = d + 1; e < n; e += 1) {
            const five = [cards[a], cards[b], cards[c], cards[d], cards[e]];
            if (evaluate(five) === target) return five;
          }
        }
      }
    }
  }
  return cards.slice(0, 5);
}

module.exports = { evaluate, nameOf, categoryOf, bestFive, isRoyal, CATEGORY };
