// Банки. Вход - вложения игроков за раздачу, выход - основной и побочные банки и выплаты.
// Все функции чистые; игроки идентифицируются номером места.

/**
 * Возврат неуравненной ставки: самая крупная ставка превышает вторую по величине - разница возвращается владельцу.
 * @param {{seat:number, total:number}[]} players
 * @returns {{ refund: { seat: number, amount: number } | null, totals: Map<number, number> }}
 */
function refundUncalled(players) {
  const totals = new Map(players.map((p) => [p.seat, p.total]));
  const sorted = [...players].sort((a, b) => b.total - a.total);
  if (sorted.length < 2 || sorted[0].total === sorted[1].total) return { refund: null, totals };
  const amount = sorted[0].total - sorted[1].total;
  totals.set(sorted[0].seat, sorted[1].total);
  return { refund: { seat: sorted[0].seat, amount }, totals };
}

/**
 * Основной и побочные банки. Фолдившие игроки оставляют в банке свои деньги, но претендовать на них не могут.
 * @param {{seat:number, total:number, folded:boolean}[]} players - total уже без неуравненной ставки
 * @returns {{ amount: number, eligible: number[] }[]}
 */
function buildPots(players) {
  const live = players.filter((p) => !p.folded && p.total > 0);
  const levels = [...new Set(live.map((p) => p.total))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  levels.forEach((level, i) => {
    const isLast = i === levels.length - 1;
    const cap = isLast ? Infinity : level; // верхний банк забирает всё, что выше (мёртвые деньги фолдивших)
    const amount = players.reduce((sum, p) => sum + Math.max(0, Math.min(p.total, cap) - Math.min(p.total, prev)), 0);
    const eligible = live.filter((p) => p.total >= level).map((p) => p.seat);
    if (amount > 0) pots.push({ amount, eligible });
    prev = level;
  });
  return pots;
}

/**
 * Делит каждый банк между лучшими руками; нечётная фишка достаётся первому победителю слева от баттона.
 * @param {{amount:number, eligible:number[]}[]} pots
 * @param {Map<number, number>|Object} scores - место -> сила руки (больше = лучше)
 * @param {number[]} orderFromButton - места в порядке «слева от баттона», по кругу
 * @returns {{ pots: { amount:number, eligible:number[], winners:number[], share:number, odd:number }[], payouts: Map<number, number> }}
 */
function distribute(pots, scores, orderFromButton) {
  const get = (seat) => (scores instanceof Map ? scores.get(seat) : scores[seat]);
  const payouts = new Map();
  const detail = pots.map((pot) => {
    const best = Math.max(...pot.eligible.map(get));
    const winners = orderFromButton.filter((seat) => pot.eligible.includes(seat) && get(seat) === best);
    const share = Math.floor(pot.amount / winners.length);
    let odd = pot.amount - share * winners.length;
    winners.forEach((seat) => {
      const extra = odd > 0 ? 1 : 0;
      odd -= extra;
      payouts.set(seat, (payouts.get(seat) || 0) + share + extra);
    });
    return { ...pot, winners, share, odd: pot.amount - share * winners.length };
  });
  return { pots: detail, payouts };
}

module.exports = { refundUncalled, buildPots, distribute };
