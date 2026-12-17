const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluate, nameOf, categoryOf, bestFive } = require('../src/games/poker/engine/evaluator');
const { cards, c } = require('./helpers');
const { shuffledDeck, seededRandomInt, cardToStr } = require('../src/games/poker/engine/deck');

const ev = (s) => evaluate(cards(s));
const name = (s) => nameOf(ev(s));

test('все 10 категорий', () => {
  assert.equal(name('As Ks Qs Js Ts 2d 3c'), 'royal_flush');
  assert.equal(name('9h 8h 7h 6h 5h Kc 2d'), 'straight_flush');
  assert.equal(name('9s 9h 9d 9c 5h Kc 2d'), 'quads');
  assert.equal(name('Ks Kh Kd 5c 5h 2c 7d'), 'full_house');
  assert.equal(name('As 9s 7s 4s 2s Kc Qd'), 'flush');
  assert.equal(name('9s 8h 7d 6c 5h 2c Kd'), 'straight');
  assert.equal(name('7s 7h 7d Kc 5h 2c 9d'), 'trips');
  assert.equal(name('Ks Kh 7d 7c 5h 2c 9d'), 'two_pair');
  assert.equal(name('Ks Kh 8d 7c 5h 2c 9d'), 'pair');
  assert.equal(name('As Kh 8d 7c 5h 2c 9d'), 'high_card');
});

test('порядок категорий строго возрастает', () => {
  const ladder = ['As Kh 8d 7c 5h 2c 9d', 'Ks Kh 8d 7c 5h 2c 9d', 'Ks Kh 7d 7c 5h 2c 9d', '7s 7h 7d Kc 5h 2c 9d', '9s 8h 7d 6c 5h 2c Kd', 'As 9s 7s 4s 2s Kc Qd',
    'Ks Kh Kd 5c 5h 2c 7d', '9s 9h 9d 9c 5h Kc 2d', '9h 8h 7h 6h 5h Kc 2d', 'As Ks Qs Js Ts 2d 3c'];
  const scores = ladder.map(ev);
  for (let i = 1; i < scores.length; i += 1) assert.ok(scores[i] > scores[i - 1], ladder[i]);
});

test('колесо A-2-3-4-5 - младший стрит; 6-high стрит его бьёт', () => {
  assert.equal(name('As 2d 3c 4h 5s 9c Kd'), 'straight');
  assert.ok(ev('2d 3c 4h 5s 6c 9d Kd') > ev('As 2d 3c 4h 5s 9c Kd'));
  assert.ok(ev('Ts Jd Qc Kh As 2c 3d') > ev('9s Td Jc Qh Ks 2c 3d')); // широкий стрит к тузу старше
});

test('стрит через туза Q-K-A-2-3 запрещён', () => {
  assert.equal(name('Qs Kd Ac 2h 3s 7c 9d'), 'high_card');
  assert.equal(name('Qs Kd Ac 2h 3s 3c 9d'), 'pair');
});

test('колесо-стритфлеш и обычный стритфлеш', () => {
  assert.equal(name('As 2s 3s 4s 5s Kd Qc'), 'straight_flush');
  assert.ok(ev('2s 3s 4s 5s 6s Kd Qc') > ev('As 2s 3s 4s 5s Kd Qc'));
});

test('7 карт с несколькими комбинациями: берётся лучшая', () => {
  // фулл-хаус против флеша на одних семи картах
  assert.equal(name('Ks Kh Kd 5s 5h 9s 2s'), 'full_house');
  // две тройки: фулл-хаус из старшей тройки и младшей как пары
  assert.equal(name('Ks Kh Kd 7s 7h 7d 2c'), 'full_house');
  assert.equal(ev('Ks Kh Kd 7s 7h 7d 2c'), ev('Ks Kh Kd 7s 7h 2c 9d')); // та же пара 7, лишняя семёрка не важна
  assert.ok(ev('Ks Kh Kd 7s 7h 7d 2c') > ev('Qs Qh Qd 7s 7h 7c 2d')); // фулл-хаус из двух троек: старшая тройка решает
  // три пары - кикер выбирается из лучшей из оставшихся
  assert.equal(ev('As Ah Kd Kc 5h 5c 4d'), ev('As Ah Kd Kc 5h 4c 4d'));
  assert.ok(ev('As Ah Kd Kc 5h 5c Qd') > ev('As Ah Kd Kc 5h 5c 4d')); // кикер Q против 4... (5 - младшая пара)
  // флеш с 6 картами одной масти - берутся старшие пять
  assert.equal(ev('As Ks 9s 7s 4s 2s Kc'), ev('As Ks 9s 7s 4s 3d Kc'));
  // стрит и флеш на разных картах: флеш выше
  assert.equal(name('9s 8s 7s 6s 2s 5d Kc'), 'flush');
});

test('кикеры решают при равных комбинациях', () => {
  assert.ok(ev('Ks Kh Ad 7c 5h 2c 9d') > ev('Ks Kh Qd 7c 5h 2c 9d'));
  assert.ok(ev('Ks Kh Ad 9c 5h 2c 3d') > ev('Ks Kh Ad 8c 5h 2c 3d'));
  assert.ok(ev('Ks Kh Qd Qc 5h 2c 3d') > ev('Ks Kh Jd Jc 5h 2c 3d'));
  assert.ok(ev('9s 9h 9d 9c Ah 2c 3d') > ev('9s 9h 9d 9c Kh 2c 3d'));
});

test('ничья: одинаковые пятёрки из разных семи карт', () => {
  // общий стрит на борде играет у обоих
  assert.equal(ev('Ts Jd Qc Kh As 2c 3d'), ev('Ts Jd Qc Kh As 4c 5d'));
  assert.equal(ev('As Kd Qc Jh 9s 2c 3d'), ev('As Kd Qc Jh 9s 4c 5d'));
  // масти не влияют на силу
  assert.equal(ev('As Kd Qc Jh 9s 2c 3d'), ev('Ah Kc Qd Js 9h 2d 3s'));
});

test('пять карт и шесть карт тоже оцениваются', () => {
  assert.equal(nameOf(evaluate(cards('As Ks Qs Js Ts'))), 'royal_flush');
  assert.equal(nameOf(evaluate(cards('2s 2h 2d 9c 9h 4d'))), 'full_house');
});

test('bestFive возвращает именно ту пятёрку, что играет', () => {
  const seven = cards('As Ks Qs Js Ts 2d 3c');
  const best = bestFive(seven);
  assert.equal(best.length, 5);
  assert.equal(evaluate(best), evaluate(seven));
  assert.ok(!best.includes(c('2d')) && !best.includes(c('3c')));
});

test('распределение категорий на 200 000 случайных семёрках близко к теоретическому', () => {
  const rnd = seededRandomInt(2026);
  const counts = {};
  const N = 200000;
  for (let i = 0; i < N; i += 1) { const d = shuffledDeck(rnd); const n = nameOf(evaluate(d.slice(0, 7))); counts[n] = (counts[n] || 0) + 1; }
  const share = (k) => (counts[k] || 0) / N;
  // теория для 7 карт: пара 43.8%, две пары 23.5%, тройка 4.83%, стрит 4.62%, флеш 3.03%, фулл-хаус 2.60%, каре 0.168%
  assert.ok(Math.abs(share('pair') - 0.438) < 0.006, `pair ${share('pair')}`);
  assert.ok(Math.abs(share('two_pair') - 0.235) < 0.006);
  assert.ok(Math.abs(share('trips') - 0.0483) < 0.003);
  assert.ok(Math.abs(share('straight') - 0.0462) < 0.003);
  assert.ok(Math.abs(share('flush') - 0.0303) < 0.003);
  assert.ok(Math.abs(share('full_house') - 0.026) < 0.003);
  assert.ok(Math.abs(share('quads') - 0.00168) < 0.0007);
});

test('сверка с эталонной библиотекой pokersolver на случайных парах (если библиотека установлена)', (t) => {
  let Hand;
  try { ({ Hand } = require('pokersolver')); } catch (err) { t.skip('pokersolver не установлен'); return; }
  const rnd = seededRandomInt(99);
  const N = Number(process.env.POKER_REF_PAIRS || 50000);
  for (let i = 0; i < N; i += 1) {
    const d = shuffledDeck(rnd);
    const board = d.slice(0, 5);
    const a = [...board, d[5], d[6]];
    const b = [...board, d[7], d[8]];
    const w = Hand.winners([Hand.solve(a.map(cardToStr)), Hand.solve(b.map(cardToStr))]);
    const expected = w.length === 2 ? 0 : (w[0].cardPool.map((x) => x.toString()).join() === a.map(cardToStr).join() || false) ? 1 : -1;
    const got = Math.sign(evaluate(a) - evaluate(b));
    if (w.length === 2) assert.equal(got, 0, `ничья ${a.map(cardToStr)} | ${b.map(cardToStr)}`);
    else assert.notEqual(got, 0);
    if (expected !== 0 && w.length === 1) {
      const ha = Hand.solve(a.map(cardToStr)); const hb = Hand.solve(b.map(cardToStr));
      const aWins = Hand.winners([ha, hb])[0] === ha;
      assert.equal(got, aWins ? 1 : -1, `${a.map(cardToStr)} | ${b.map(cardToStr)}`);
    }
  }
});
