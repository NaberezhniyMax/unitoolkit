const crypto = require('crypto');

// Карта - целое 0..51: ранг = c % 13 (0 = двойка ... 12 = туз), масть = floor(c / 13) (0 s, 1 h, 2 d, 3 c).
// Тасование - Fisher-Yates на crypto.randomInt. Math.random в движке запрещён (ТЗ 10.3):
// источник случайности передаётся параметром, поэтому тесты подставляют детерминированный генератор.
const RANKS = '23456789TJQKA';
const SUITS = 'shdc';

const rankOf = (c) => c % 13;
const suitOf = (c) => Math.floor(c / 13);
const cardToStr = (c) => `${RANKS[rankOf(c)]}${SUITS[suitOf(c)]}`;
function strToCard(s) {
  const rank = RANKS.indexOf(String(s)[0].toUpperCase());
  const suit = SUITS.indexOf(String(s)[1].toLowerCase());
  if (rank < 0 || suit < 0 || String(s).length !== 2) throw new Error(`Некорректная карта: ${s}`);
  return suit * 13 + rank;
}

/** @param {(n: number) => number} randomInt - целое в [0, n) */
function shuffledDeck(randomInt = (n) => crypto.randomInt(n)) {
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** Детерминированный генератор для тестов (mulberry32), возвращает randomInt(n). */
function seededRandomInt(seed) {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

module.exports = { RANKS, SUITS, rankOf, suitOf, cardToStr, strToCard, shuffledDeck, seededRandomInt };
