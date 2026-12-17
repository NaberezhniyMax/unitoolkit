const test = require('node:test');
const assert = require('node:assert/strict');
const { decide, botView, makeRng, chen, equity, DECISION_BUDGET_MS } = require('../src/games/poker/bots/botBrain');
const { simulate } = require('../src/games/poker/bots/sim');
const { newHand, cards, legalActions, applyAction } = require('./helpers');

function viewFor(holes, board, { stacks = [2000, 2000], seat = 0, button = 0 } = {}) {
  const { state } = newHand({ stacks, button, holes, board });
  return { state, view: botView(state, state.toAct, legalActions(state, state.toAct)) };
}

test('бот видит только публичное: в виде нет колоды и чужих карт', () => {
  const { state } = newHand({ stacks: [1000, 1000, 1000], holes: { 0: 'As Ad', 1: 'Kc Kd', 2: 'Qs Qd' }, board: '2c 7d 9h Js 3c' });
  const view = botView(state, 0, legalActions(state, 0));
  const json = JSON.stringify(view);
  assert.ok(!('deck' in view));
  assert.ok(!json.includes('"hole":[' + state.players[1].hole.join(',') + ']'), 'чужие карты не попали в вид');
  view.players.forEach((p) => assert.ok(!('hole' in p)));
  assert.equal(view.me.hole.length, 2);
});

test('детерминизм: один и тот же сид даёт одно и то же решение', () => {
  const { view } = viewFor({ 0: 'Ah Kh', 1: '7c 2d' }, '2c 7d 9h Js 3c');
  const a = decide(view, { level: 'medium', rng: makeRng(5), sims: 150 }).action;
  const b = decide(view, { level: 'medium', rng: makeRng(5), sims: 150 }).action;
  assert.deepEqual(a, b);
});

test('Chen: пара тузов выше мусора', () => {
  assert.ok(chen(cards('As Ad')) > chen(cards('7c 2d')) + 10);
  assert.ok(chen(cards('As Ks')) > chen(cards('As Kd')));
});

test('эквити: AA против одного оппонента ~85%, 72o ~35%', () => {
  const rng = makeRng(3);
  const aa = equity(cards('As Ad'), [], 1, rng, { sims: 4000, budgetMs: 2000 }).equity;
  const trash = equity(cards('7c 2d'), [], 1, rng, { sims: 4000, budgetMs: 2000 }).equity;
  assert.ok(aa > 0.82 && aa < 0.88, `AA ${aa}`);
  assert.ok(trash > 0.3 && trash < 0.4, `72o ${trash}`);
});

test('Средний: рейзит премиум префлоп и сбрасывает мусор против большого рейза', () => {
  // место 0 = баттон/SB heads-up ходит первым
  const premium = viewFor({ 0: 'As Ad', 1: '7c 2d' }, '2c 7d 9h Js 3c').view;
  const act = decide(premium, { level: 'medium', rng: makeRng(1) }).action;
  assert.ok(['raise', 'bet', 'allin'].includes(act.type), JSON.stringify(act));

  const { state } = newHand({ stacks: [2000, 2000, 2000], button: 0, holes: { 0: '7c 2d', 1: '9s 3d', 2: 'Ac Kd' }, board: '2c 7d 9h Js 3c' });
  const afterRaise = applyAction(state, { seat: 0, type: 'raise', amount: 200 }).state; // 7-2 открывает рейзом, место 1 (SB) решает
  const v = botView(afterRaise, 1, legalActions(afterRaise, 1));
  const fold = decide(v, { level: 'medium', rng: makeRng(2) }).action;
  assert.equal(fold.type, 'fold');
});

test('любой уровень на 3000 случайных ситуаций выдаёт только допустимые действия', () => {
  const { shuffledDeck, seededRandomInt } = require('../src/games/poker/engine/deck');
  const { startHand, applyActionMut } = require('../src/games/poker/engine/hand');
  const int = seededRandomInt(77);
  const rng = makeRng(8);
  let n = 0;
  for (const level of ['easy', 'medium', 'hard']) {
    let hands = 0;
    while (hands < 90) {
      const players = Array.from({ length: 2 + Math.floor(rng() * 5) }, (_, seat) => ({ seat, id: `p${seat}`, stack: 30 + Math.floor(rng() * 3000) }));
      const st = startHand({ handId: 'x', handNo: hands, players, button: 0, blinds: { sb: 10, bb: 20 }, deck: shuffledDeck(int) }).state;
      while (!st.done) {
        const legal = legalActions(st, st.toAct);
        const { action } = decide(botView(st, st.toAct, legal), { level, rng, sims: 60 });
        applyActionMut(st, { seat: st.toAct, ...action }); // нелегальное действие бросило бы RuleError
        n += 1;
      }
      hands += 1;
    }
  }
  assert.ok(n > 1000);
});

test('время решения: Средний и Сложный укладываются в 150 мс (p95)', () => {
  const times = [];
  const { shuffledDeck, seededRandomInt } = require('../src/games/poker/engine/deck');
  const { startHand, applyActionMut } = require('../src/games/poker/engine/hand');
  const int = seededRandomInt(5);
  for (let h = 0; h < 25; h += 1) {
    const players = Array.from({ length: 6 }, (_, seat) => ({ seat, id: `p${seat}`, stack: 2000 }));
    const st = startHand({ handId: 'x', handNo: h, players, button: h % 6, blinds: { sb: 10, bb: 20 }, deck: shuffledDeck(int) }).state;
    while (!st.done) {
      const legal = legalActions(st, st.toAct);
      const level = h % 2 ? 'hard' : 'medium';
      const t = Date.now();
      const { action } = decide(botView(st, st.toAct, legal), { level, rng: makeRng(h + st.log.length) });
      times.push(Date.now() - t);
      applyActionMut(st, { seat: st.toAct, ...action });
    }
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.floor(times.length * 0.95)];
  assert.ok(p95 <= DECISION_BUDGET_MS, `p95 = ${p95} мс`);
});

/** «Дубликатные» партии: одни и те же раздачи играются дважды с обменом мест - разброс карт почти не влияет на итог. */
function duplicateNet(strong, weak, hands, seed) {
  const a = simulate({ levels: [strong, weak], hands, seed, sims: 100 });
  const b = simulate({ levels: [weak, strong], hands, seed, sims: 100 });
  return (a.net[0] + b.net[1]) / (2 * hands);
}

test('симуляция (дубликатные раздачи): Сложный обыгрывает Лёгкого в обеих рассадках', () => {
  const v = duplicateNet('hard', 'easy', 300, 11);
  assert.ok(v > 0, `hard против easy: ${v.toFixed(3)} bb/раздачу`);
});

test('симуляция (дубликатные раздачи, 3 сида): Средний обыгрывает Лёгкого в среднем', () => {
  const v = [21, 22, 23].reduce((sum, seed) => sum + duplicateNet('medium', 'easy', 250, seed), 0) / 3;
  assert.ok(v > 0, `medium против easy: ${v.toFixed(3)} bb/раздачу`);
});

test('симуляция: сумма результатов за столом равна нулю', () => {
  const res = simulate({ levels: ['medium', 'easy', 'hard', 'easy'], hands: 40, seed: 5, sims: 60 });
  assert.ok(Math.abs(res.net.reduce((a, b) => a + b, 0)) < 1e-6);
  assert.ok(res.decisions > 100);
});
