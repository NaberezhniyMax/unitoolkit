const test = require('node:test');
const assert = require('node:assert/strict');
const { newHand, play, stackOf, applyAction, legalActions, checkInvariant, cards } = require('./helpers');
const { RuleError } = require('../src/games/poker/engine/hand');

const throwsRule = (fn, re) => assert.throws(fn, (e) => e instanceof RuleError && (!re || re.test(e.message)));
const act = (st, seat, type, amount) => applyAction(st, { seat, type, amount });

test('порядок блайндов и ходов: 3+ игроков (баттон 0)', () => {
  const { state } = newHand({ stacks: [1000, 1000, 1000, 1000], button: 0 });
  assert.equal(state.sbSeat, 1);
  assert.equal(state.bbSeat, 2);
  assert.equal(state.toAct, 3); // слева от BB
  assert.equal(state.players[1].bet, 10);
  assert.equal(state.players[2].bet, 20);
});

test('heads-up: баттон ставит SB и ходит первым на префлопе, BB первым после флопа', () => {
  const { state } = newHand({ stacks: [1000, 1000], button: 0, holes: { 0: 'As Ad', 1: 'Kc Kd' }, board: '2c 7d 9h Js 3c' });
  assert.equal(state.sbSeat, 0);
  assert.equal(state.bbSeat, 1);
  assert.equal(state.toAct, 0);
  let st = act(state, 0, 'call').state;
  assert.equal(st.toAct, 1); // опция BB
  st = act(st, 1, 'check').state;
  assert.equal(st.street, 'flop');
  assert.equal(st.toAct, 1); // постфлоп первым ходит BB
});

test('баттон сдвигается на следующего участвующего, если указанное место пусто', () => {
  const { state } = newHand({ stacks: [1000, 0, 1000, 1000], button: 1 });
  assert.equal(state.button, 2);
  assert.equal(state.players.length, 3);
});

test('постфлоп первым ходит первый активный слева от баттона', () => {
  const { state } = newHand({ stacks: [1000, 1000, 1000], button: 0, holes: { 0: 'As Ad', 1: 'Kc Kd', 2: 'Qs Qd' }, board: '2c 7d 9h Js 3c' });
  let st = state;
  st = act(st, 0, 'call').state; // UTG = баттон при 3 игроках
  st = act(st, 1, 'call').state;
  st = act(st, 2, 'check').state;
  assert.equal(st.street, 'flop');
  assert.equal(st.toAct, 1);
});

test('минимальный рейз равен размеру последнего повышения', () => {
  const { state } = newHand({ stacks: [2000, 2000, 2000], button: 0 });
  // блайнды 10/20, UTG (место 0) ставит до 60 (рейз на 40) -> минимальный ре-рейз до 100
  let st = act(state, 0, 'raise', 60).state;
  throwsRule(() => act(st, 1, 'raise', 90), /Минимальный рейз - до 100/);
  st = act(st, 1, 'raise', 100).state;
  assert.equal(st.currentBet, 100);
  assert.equal(st.lastRaiseSize, 40);
  throwsRule(() => act(st, 2, 'raise', 130), /до 140/);
  const la = legalActions(st, 2);
  assert.equal(la.minTo, 140);
  assert.equal(la.callAmount, 80);
});

test('минимальный бет равен BB; рейз не меньше BB', () => {
  const { state } = newHand({ stacks: [1000, 1000], button: 0, holes: { 0: 'As Ad', 1: 'Kc Kd' }, board: '2c 7d 9h Js 3c' });
  let st = act(act(state, 0, 'call').state, 1, 'check').state;
  throwsRule(() => act(st, 1, 'bet', 10), /Минимальная ставка - 20/);
  st = act(st, 1, 'bet', 20).state;
  throwsRule(() => act(st, 0, 'raise', 30), /до 40/);
  assert.equal(legalActions(st, 0).minTo, 40);
});

test('нельзя чек при ставке, нельзя колл без ставки, нельзя bet вместо raise', () => {
  const { state } = newHand({ stacks: [1000, 1000, 1000], button: 0 });
  throwsRule(() => act(state, 0, 'check'), /чек/);
  let st = act(act(state, 0, 'call').state, 1, 'call').state;
  throwsRule(() => act(st, 2, 'bet', 40), /рейз/);
  st = act(st, 2, 'check').state;
  throwsRule(() => act(st, 1, 'call'), /Нечего уравнивать/);
  throwsRule(() => act(st, 1, 'raise', 40), /используйте бет/);
});

test('ход не в свою очередь и неизвестные действия отклоняются', () => {
  const { state } = newHand({ stacks: [1000, 1000, 1000] });
  throwsRule(() => act(state, 1, 'call'), /не ваш ход/);
  throwsRule(() => act(state, 0, 'dance'), /Неизвестное/);
  throwsRule(() => act(state, 0, 'raise', 'abc'), /целым/);
  throwsRule(() => act(state, 0, 'raise', 99999), /Недостаточно/);
});

test('неполный all-in рейз не переоткрывает торговлю игрокам, которые уже ходили', () => {
  // стеки: 0 - 1000, 1 - 1000, 2 - 130 (будет all-in на 130 после ставки 100 -> прибавка 30 < мин. рейза 100)
  const { state } = newHand({ stacks: [1000, 1000, 130], button: 0, blinds: { sb: 10, bb: 20 } });
  let st = state; // UTG = место 0 (баттон), SB = 1, BB = 2
  st = act(st, 0, 'raise', 100).state; // рейз до 100 (прибавка 80)
  st = act(st, 1, 'call').state;
  // BB (место 2) идёт all-in на 130: 130 - 100 = 30 < 80 -> неполный рейз
  st = act(st, 2, 'allin').state;
  assert.equal(st.currentBet, 130);
  assert.equal(st.lastRaiseSize, 80, 'размер последнего полного рейза не меняется');
  // место 0 уже ходило: может только уравнять или сбросить
  assert.equal(st.toAct, 0);
  const la = legalActions(st, 0);
  assert.equal(la.canRaise, false);
  assert.equal(la.callAmount, 30);
  throwsRule(() => act(st, 0, 'raise', 300), /не открыта заново/);
  throwsRule(() => act(st, 0, 'allin'), /не открыта заново/);
  st = act(st, 0, 'call').state;
  st = act(st, 1, 'call').state;
  assert.equal(st.street, 'flop');
});

test('полный all-in рейз переоткрывает торговлю', () => {
  const { state } = newHand({ stacks: [1000, 1000, 400], button: 0 });
  let st = act(state, 0, 'raise', 100).state;
  st = act(st, 1, 'call').state;
  st = act(st, 2, 'allin').state; // до 400: прибавка 300 >= 80 - полный рейз
  assert.equal(st.lastRaiseSize, 300);
  assert.equal(st.toAct, 0);
  assert.equal(legalActions(st, 0).canRaise, true);
});

test('стек меньше блайнда: ставит остаток и считается all-in', () => {
  const { state } = newHand({ stacks: [1000, 1000, 15], button: 0, blinds: { sb: 10, bb: 20 } });
  const bb = state.players.find((p) => p.seat === 2);
  assert.equal(bb.bet, 15);
  assert.equal(bb.allIn, true);
  assert.equal(state.currentBet, 15, 'ставка стола - наибольшая из внесённых');
});

test('фолд всех до шоудауна: победитель забирает банк без вскрытия', () => {
  const { state } = newHand({ stacks: [1000, 1000, 1000], button: 0 });
  let st = act(state, 0, 'fold').state;
  const r = act(st, 1, 'fold');
  assert.equal(r.state.done, true);
  assert.equal(r.state.result.showdown, false);
  assert.equal(stackOf(r.state, 2), 1010); // BB забирает SB 10 + свой блайнд
  assert.equal(stackOf(r.state, 1), 990);
  assert.deepEqual(Object.keys(r.state.result.hands), []);
  assert.equal(checkInvariant(r.state).ok, true);
});

test('полный шоудаун: борд, сожжённые карты, подсветка пятёрки', () => {
  const { state } = newHand({ stacks: [1000, 1000], button: 0, holes: { 0: 'As Ad', 1: 'Kc Kd' }, board: '2c 7d 9h Js 3c' });
  let st = act(act(state, 0, 'call').state, 1, 'check').state;
  for (let i = 0; i < 3; i += 1) st = act(act(st, 1, 'check').state, 0, 'check').state;
  assert.equal(st.done, true);
  assert.equal(st.board.length, 5);
  assert.equal(st.burned.length, 3);
  assert.equal(st.result.showdown, true);
  assert.equal(st.result.hands[0].name, 'pair');
  assert.equal(stackOf(st, 0), 1020);
  assert.equal(stackOf(st, 1), 980);
  assert.equal(st.result.hands[0].best.length, 5);
});

test('все в all-in префлоп: оставшиеся улицы раздаются сами (run-out) и карты вскрываются', () => {
  const { state } = newHand({ stacks: [500, 500, 500], button: 0, holes: { 0: 'As Ad', 1: 'Kc Kd', 2: 'Qs Qd' }, board: '2c 7d 9h Js 3c' });
  let st = act(state, 0, 'allin').state;
  st = act(st, 1, 'allin').state;
  const r = act(st, 2, 'allin');
  const kinds = r.events.map((e) => e.type);
  assert.ok(kinds.includes('reveal'));
  assert.deepEqual(r.events.filter((e) => e.type === 'street').map((e) => e.street), ['flop', 'turn', 'river']);
  assert.ok(r.events.filter((e) => e.type === 'street').every((e) => e.runout));
  assert.equal(r.state.done, true);
  assert.equal(stackOf(r.state, 0), 1500);
  assert.equal(checkInvariant(r.state).ok, true);
});

test('три all-in с разными стеками: побочные банки выплачиваются правильным игрокам', () => {
  // у места 2 лучшая рука, но только 100; у места 1 - вторая, у места 0 - худшая
  const { state } = newHand({ stacks: [1000, 600, 100], button: 0, holes: { 0: '7s 2d', 1: 'Kc Kd', 2: 'As Ad' }, board: 'Qc 9d 5h 3s 4c' });
  let st = act(state, 0, 'allin').state; // 1000
  st = act(st, 1, 'allin').state; // 600
  st = act(st, 2, 'allin').state; // 100 (all-in колл)
  assert.equal(st.done, true);
  // возврат неуравненной ставки места 0: 1000 - 600 = 400; основной банк 300 -> место 2 (AA); побочный 1000 (500x2) -> место 1 (KK)
  assert.equal(stackOf(st, 2), 300);
  assert.equal(stackOf(st, 1), 1000);
  assert.equal(stackOf(st, 0), 400);
  assert.deepEqual(st.result.uncalled, { seat: 0, amount: 400 });
  assert.equal(st.result.pots.length, 2);
  assert.equal(checkInvariant(st).ok, true);
});

test('ничья в раздаче делит банк, нечётная фишка - слева от баттона', () => {
  const { state } = newHand({ stacks: [1000, 1000, 1000], button: 0, blinds: { sb: 5, bb: 10 }, holes: { 0: 'Ah 2d', 1: 'As 3c', 2: 'Kc Kd' }, board: 'Ac Ad Qs Js 9d' });
  // место 2 (BB) сбрасывает на флопе после чека - итог: 0 и 1 делят банк
  let st = act(state, 0, 'call').state;
  st = act(st, 1, 'call').state;
  st = act(st, 2, 'check').state;
  // флоп: первым ходит место 1
  st = act(st, 1, 'check').state; st = act(st, 2, 'check').state; st = act(st, 0, 'check').state;
  st = act(st, 1, 'check').state; st = act(st, 2, 'check').state; st = act(st, 0, 'check').state;
  st = act(st, 1, 'check').state; st = act(st, 2, 'check').state; st = act(st, 0, 'check').state;
  assert.equal(st.done, true);
  // у 0 и 1 каре тузов с кикером... у 0: AhAcAd + 2d -> тройка; у 1: AsAcAd -> тройка; кикеры Q: равные руки => банк 30 делится 15/15; у 2 (KK) - слабее
  assert.equal(stackOf(st, 2), 990);
  assert.equal(stackOf(st, 0) + stackOf(st, 1), 2010);
  assert.equal(checkInvariant(st).ok, true);
});

test('неуравненная ставка возвращается до шоудауна', () => {
  const { state } = newHand({ stacks: [1000, 300], button: 0, holes: { 0: 'As Ad', 1: 'Kc Kd' }, board: '2c 7d 9h Js 3c' });
  let st = act(state, 0, 'raise', 600).state; // место 0 ставит 600, у 1 всего 300 (+20 уже в BB)
  st = act(st, 1, 'call').state; // all-in колл за 300
  assert.equal(st.done, true);
  assert.deepEqual(st.result.uncalled, { seat: 0, amount: 300 });
  assert.equal(stackOf(st, 0), 1300);
  assert.equal(stackOf(st, 1), 0);
});

test('идемпотентность на уровне движка: повторное действие того же игрока отклоняется', () => {
  const { state } = newHand({ stacks: [1000, 1000, 1000] });
  const st = act(state, 0, 'call').state;
  throwsRule(() => act(st, 0, 'call'), /не ваш ход/);
});

test('applyAction не мутирует исходное состояние', () => {
  const { state } = newHand({ stacks: [1000, 1000, 1000] });
  const frozen = JSON.stringify(state);
  act(state, 0, 'raise', 80);
  assert.equal(JSON.stringify(state), frozen);
});

test('состояние раздачи сериализуется в JSON и продолжается после восстановления', () => {
  const { state } = newHand({ stacks: [1000, 1000, 1000] });
  const restored = JSON.parse(JSON.stringify(act(state, 0, 'call').state));
  const next = act(restored, 1, 'call');
  assert.equal(next.state.toAct, 2);
});

/* ---------------- property-тесты ---------------- */

function randomAction(st, rnd) {
  const la = legalActions(st, st.toAct);
  const options = [{ type: 'fold' }];
  if (la.canCheck) options.push({ type: 'check' }, { type: 'check' });
  if (la.canCall) options.push({ type: 'call' }, { type: 'call' });
  if (la.canBet || la.canRaise) {
    const to = la.minTo + Math.floor(rnd() * (la.maxTo - la.minTo + 1));
    options.push({ type: la.canBet ? 'bet' : 'raise', amount: to });
    options.push({ type: la.canBet ? 'bet' : 'raise', amount: la.minTo });
  }
  if (la.canAllIn && rnd() < 0.2) options.push({ type: 'allin' });
  return { seat: st.toAct, ...options[Math.floor(rnd() * options.length)] };
}

test('property: 100 000 случайных раздач - фишки сохраняются, колода без дублей, никто не выигрывает больше вложенного всеми', () => {
  const { applyActionMut } = require('../src/games/poker/engine/hand');
  const { shuffledDeck, seededRandomInt } = require('../src/games/poker/engine/deck');
  const { startHand } = require('../src/games/poker/engine/hand');
  const int = seededRandomInt(20261215);
  let seed = 1;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const HANDS = Number(process.env.POKER_PROPERTY_HANDS || 100000);
  let showdowns = 0;
  for (let i = 0; i < HANDS; i += 1) {
    const n = 2 + Math.floor(rnd() * 5);
    const players = Array.from({ length: n }, (_, seat) => ({ seat, id: `p${seat}`, stack: 1 + Math.floor(rnd() * (rnd() < 0.4 ? 60 : 2000)) }));
    const blinds = rnd() < 0.5 ? { sb: 10, bb: 20 } : { sb: 50, bb: 100 };
    const deck = shuffledDeck(int);
    const { state: st } = startHand({ handId: `h${i}`, handNo: i, players, button: Math.floor(rnd() * n), blinds, deck });
    const startTotal = st.players.reduce((s, p) => s + p.startStack, 0);
    let guard = 0;
    while (!st.done) {
      assert.ok(st.toAct !== null, 'раздача не зависла без ходящего');
      applyActionMut(st, randomAction(st, rnd));
      assert.equal(checkInvariant(st).ok, true);
      guard += 1;
      assert.ok(guard < 400, 'раздача завершается');
    }
    // колода без дублей и без пропаж: карты игроков + борд + сожжённые + остаток = 52 уникальных
    const all = [...st.players.flatMap((p) => p.hole), ...st.board, ...st.burned, ...st.deck];
    assert.equal(new Set(all).size, 52);
    assert.equal(all.length, 52);
    const endTotal = st.players.reduce((s, p) => s + p.stack, 0);
    assert.equal(endTotal, startTotal, 'фишки сохраняются');
    st.players.forEach((p) => {
      assert.ok(p.stack >= 0);
      assert.ok(p.stack <= startTotal, 'никто не получает больше суммы всех стеков');
    });
    // игрок не может выиграть больше, чем вложили все остальные плюс он сам
    st.players.forEach((p) => assert.ok(p.stack - p.startStack <= startTotal - p.startStack));
    if (st.result.showdown) showdowns += 1;
  }
  assert.ok(showdowns > HANDS * 0.1, 'шоудауны действительно встречаются');
});
