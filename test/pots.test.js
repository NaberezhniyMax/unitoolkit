const test = require('node:test');
const assert = require('node:assert/strict');
const { refundUncalled, buildPots, distribute } = require('../src/games/poker/engine/pots');

const P = (seat, total, folded = false) => ({ seat, total, folded });
const sum = (pots) => pots.reduce((s, p) => s + p.amount, 0);

test('неуравненная ставка возвращается владельцу', () => {
  const { refund, totals } = refundUncalled([P(0, 500), P(1, 300), P(2, 300, true)]);
  assert.deepEqual(refund, { seat: 0, amount: 200 });
  assert.equal(totals.get(0), 300);
});

test('если две крупнейшие ставки равны - возврата нет', () => {
  assert.equal(refundUncalled([P(0, 100), P(1, 100)]).refund, null);
});

test('все равны: один банк, все претендуют', () => {
  const pots = buildPots([P(0, 100), P(1, 100), P(2, 100)]);
  assert.deepEqual(pots, [{ amount: 300, eligible: [0, 1, 2] }]);
});

test('2 игрока, all-in разных стеков: после возврата один банк', () => {
  const { totals } = refundUncalled([P(0, 1000), P(1, 400)]);
  const pots = buildPots([P(0, totals.get(0)), P(1, totals.get(1))]);
  assert.deepEqual(pots, [{ amount: 800, eligible: [0, 1] }]);
});

test('три игрока, три разных стека: основной банк и два побочных', () => {
  const players = [P(0, 100), P(1, 300), P(2, 600)];
  const { totals, refund } = refundUncalled(players);
  assert.deepEqual(refund, { seat: 2, amount: 300 });
  const pots = buildPots(players.map((p) => ({ ...p, total: totals.get(p.seat) })));
  assert.deepEqual(pots, [{ amount: 300, eligible: [0, 1, 2] }, { amount: 400, eligible: [1, 2] }]);
});

test('четыре all-in разных размеров: цепочка сайд-потов и сумма сходится', () => {
  const players = [P(0, 50), P(1, 150), P(2, 400), P(3, 400)];
  const pots = buildPots(players);
  assert.deepEqual(pots, [
    { amount: 200, eligible: [0, 1, 2, 3] },
    { amount: 300, eligible: [1, 2, 3] },
    { amount: 500, eligible: [2, 3] },
  ]);
  assert.equal(sum(pots), 1000);
});

test('фолдивший оставляет деньги в банке, но не претендует', () => {
  const pots = buildPots([P(0, 200), P(1, 200), P(2, 120, true)]);
  assert.deepEqual(pots, [{ amount: 520, eligible: [0, 1] }]);
});

test('фолдивший вложил больше короткого all-in: избыток уходит в побочный банк, а не пропадает', () => {
  const pots = buildPots([P(0, 100), P(1, 300), P(2, 300, true), P(3, 300)]);
  assert.equal(sum(pots), 1000);
  assert.deepEqual(pots[0].eligible, [0, 1, 3]);
  assert.deepEqual(pots[1].eligible, [1, 3]);
});

test('выплаты: короткий стек выигрывает только основной банк', () => {
  const pots = buildPots([P(0, 100), P(1, 300), P(2, 300)]);
  const scores = new Map([[0, 900], [1, 500], [2, 100]]);
  const { payouts } = distribute(pots, scores, [1, 2, 0]);
  assert.equal(payouts.get(0), 300);
  assert.equal(payouts.get(1), 400);
  assert.equal(payouts.get(2) || 0, 0);
});

test('ничья в сайд-поте делится поровну между теми, кто в нём участвует', () => {
  const pots = buildPots([P(0, 100), P(1, 300), P(2, 300)]);
  const scores = new Map([[0, 900], [1, 500], [2, 500]]);
  const { payouts } = distribute(pots, scores, [1, 2, 0]);
  assert.equal(payouts.get(0), 300);
  assert.equal(payouts.get(1), 200);
  assert.equal(payouts.get(2), 200);
});

test('нечётная фишка уходит первому победителю слева от баттона', () => {
  const pots = [{ amount: 101, eligible: [0, 1, 2] }];
  const scores = new Map([[0, 5], [1, 5], [2, 1]]);
  // порядок от баттона: 2, 0, 1 -> первый победитель в этом порядке - место 0
  const { payouts, pots: detail } = distribute(pots, scores, [2, 0, 1]);
  assert.equal(payouts.get(0), 51);
  assert.equal(payouts.get(1), 50);
  assert.equal(detail[0].odd, 1);
  // порядок от другого баттона: 1 впереди
  const second = distribute(pots, scores, [1, 2, 0]);
  assert.equal(second.payouts.get(1), 51);
  assert.equal(second.payouts.get(0), 50);
});

test('три победителя и две лишние фишки: достаются первым двум по порядку', () => {
  const pots = [{ amount: 302, eligible: [0, 1, 2, 3] }];
  const scores = new Map([[0, 7], [1, 7], [2, 7], [3, 1]]);
  const { payouts } = distribute(pots, scores, [0, 1, 2, 3]);
  assert.equal(payouts.get(0), 101);
  assert.equal(payouts.get(1), 101);
  assert.equal(payouts.get(2), 100);
});

test('сумма выплат всегда равна сумме банков (случайные стеки)', () => {
  for (let i = 0; i < 2000; i += 1) {
    const n = 2 + Math.floor(Math.random() * 5);
    const players = Array.from({ length: n }, (_, seat) => P(seat, 1 + Math.floor(Math.random() * 1000), Math.random() < 0.25));
    if (players.every((p) => p.folded)) players[0].folded = false;
    const { totals, refund } = refundUncalled(players);
    const adjusted = players.map((p) => ({ ...p, total: totals.get(p.seat) }));
    const pots = buildPots(adjusted);
    const scores = new Map(players.map((p) => [p.seat, Math.floor(Math.random() * 4)]));
    const { payouts } = distribute(pots, scores, players.map((p) => p.seat));
    const paid = [...payouts.values()].reduce((a, b) => a + b, 0);
    assert.equal(paid + (refund ? refund.amount : 0), players.reduce((s, p) => s + p.total, 0));
  }
});
