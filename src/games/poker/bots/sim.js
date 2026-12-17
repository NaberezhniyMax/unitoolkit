const { startHand, applyActionMut, legalActions, checkInvariant } = require('../engine/hand');
const { shuffledDeck, seededRandomInt } = require('../engine/deck');
const { decide, botView, makeRng } = require('./botBrain');

/**
 * Симуляция кэш-игры ботов (для тестов и подбора силы): стеки каждый раз сбрасываются до `bb * depth`,
 * результат - чистый выигрыш каждого места за все раздачи, в больших блайндах.
 * @param {{ levels: string[], hands: number, seed?: number, bb?: number, depth?: number, sims?: number, styles?: string[] }} opts
 */
function simulate({ levels, hands, seed = 1, bb = 20, depth = 100, sims = 0, styles: styleList = null }) {
  const int = seededRandomInt(seed);
  const n = levels.length;
  const rngs = levels.map((_, i) => makeRng(seed * 31 + i));
  const styles = styleList || levels.map(() => 'default'); // одинаковый стиль, чтобы сравнивать именно уровни
  const net = new Array(n).fill(0);
  const tableStats = { folds: 0, faced: 0 };
  let decisions = 0; let maxMs = 0;

  for (let h = 0; h < hands; h += 1) {
    const players = levels.map((_, seat) => ({ seat, id: `b${seat}`, stack: bb * depth }));
    const st = startHand({ handId: `s${h}`, handNo: h, players, button: h % n, blinds: { sb: bb / 2, bb }, deck: shuffledDeck(int) }).state;
    while (!st.done) {
      const seat = st.toAct;
      const legal = legalActions(st, seat);
      const { action, thinkMs } = decide(botView(st, seat, legal), { level: levels[seat], style: styles[seat], rng: rngs[seat], table: tableStats, sims });
      if (legal.callAmount > 0 || st.currentBet > 0) { tableStats.faced += 1; if (action.type === 'fold') tableStats.folds += 1; }
      decisions += 1; maxMs = Math.max(maxMs, thinkMs);
      applyActionMut(st, { seat, ...action });
    }
    if (!checkInvariant(st).ok) throw new Error('Нарушен инвариант фишек в симуляции');
    st.players.forEach((p) => { net[p.seat] += (p.stack - p.startStack) / bb; });
  }
  return { net, perHand: net.map((x) => x / hands), decisions, maxMs };
}

module.exports = { simulate };
