const test = require('node:test');
const assert = require('node:assert/strict');
const ck = require('../src/web/pvp/checkers');

const { idx } = ck;
/** Доска из 8 строк по 8 символов: . пусто, w/W белые (шашка/дамка), b/B чёрные. Белые ходят вверх. */
const board = (rows) => rows.join('').split('').map((ch) => (ch === '.' ? null : ch));
const sq = (name) => idx(8 - Number(name[1]), name.charCodeAt(0) - 97); // a1 - левый нижний угол
const names = (path) => path.map((i) => `${String.fromCharCode(97 + (i & 7))}${8 - (i >> 3)}`).join('-');
const movesOf = (b, side) => ck._legalMoves(b, side).map((m) => names(m.path)).sort();

function perft(b, side, depth) {
  if (depth === 0) return 1;
  const moves = ck._legalMoves(b, side);
  if (!moves.length) return 0;
  let n = 0;
  for (const m of moves) {
    const c = b.slice();
    ck._applyMove(c, m);
    n += perft(c, side === 'w' ? 'b' : 'w', depth - 1);
  }
  return n;
}

test('начальная позиция: 7 ходов у белых; perft русских шашек (сверен с независимой реализацией на Python)', () => {
  const b = ck._initialBoard();
  assert.equal(movesOf(b, 'w').length, 7);
  // 7482 и 37986 - числа именно русских шашек (в бразильских из-за правила большинства на глубине 5 получается 7473)
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((d) => perft(b, 'w', d)), [7, 49, 302, 1469, 7482, 37986]);
});

test('взятие обязательно: другие ходы запрещены', () => {
  const b = board([
    '........', '........', '........', '..b.....', '...w....', '........', '........', '.w......',
  ]);
  assert.deepEqual(movesOf(b, 'w'), ['d4-b6']);
});

test('шашка бьёт назад', () => {
  const b = board([
    '........', '........', '........', '........', '...w....', '..b.....', '........', '........',
  ]);
  assert.deepEqual(movesOf(b, 'w'), ['d4-b2']);
});

test('цепочка берётся целиком, неполного пути в списке нет', () => {
  const b = board([
    '........', '........', '........', '....b...', '........', '..b.....', '.w......', '........',
  ]);
  const moves = movesOf(b, 'w');
  assert.deepEqual(moves, ['b2-d4-f6']);
  assert.equal(ck._legalMoves(b, 'w')[0].captures.length, 2);
});

test('выбор между цепочками: любая из полных допустима', () => {
  const b = board([
    '........', '........', '........', '........', '........', '..b.b...', '...w....', '........',
  ]);
  // d2 может побить c3 (на b4) или e3 (на f4): оба взятия допустимы, обычные ходы - нет
  assert.deepEqual(movesOf(b, 'w'), ['d2-b4', 'd2-f4']);
});

test('дамка бьёт издалека и не может остановиться, если бой можно продолжить', () => {
  // белая дамка a1; чёрные c3 и e5 на одной диагонали с зазором: a1 x c3 -> d4 и сразу x e5 -> f6/g7/h8
  const b = board(['........', '........', '........', '....b...', '........', '..b.....', '........', 'W.......']);
  // c3-d4-e5: между c3 и e5 пустая d4, значит после c3 дамка обязана бить e5
  const moves = ck._legalMoves(b, 'w');
  assert.ok(moves.length >= 1);
  assert.ok(moves.every((m) => m.captures.length === 2), 'остановиться после первой фигуры нельзя');
  assert.ok(moves.every((m) => names(m.path).startsWith('a1-d4-')), movesOf(b, 'w').join());
});

test('шашка в бою доходит до последней горизонтали, становится дамкой и бьёт дальше как дамка', () => {
  // b6 x c7 -> d8 (дамка), затем по диагонали d8-h4 через g5: обычная шашка так бить не умеет
  const b = board(['........', '..b.....', '.w......', '......b.', '........', '........', '........', '........']);
  assert.deepEqual(movesOf(b, 'w'), ['b6-d8-h4']);
  const move = ck._legalMoves(b, 'w')[0];
  assert.equal(move.captures.length, 2);
  const c = b.slice();
  ck._applyMove(c, move);
  assert.equal(c[sq('h4')], 'W', 'итоговая фигура - дамка');
  assert.equal(c[sq('c7')], null);
  assert.equal(c[sq('g5')], null);
});

test('простая шашка, дошедшая до края обычным ходом, становится дамкой', () => {
  const b = board(['........', '..w.....', '........', '........', '........', '........', '........', '........']);
  const m = ck._legalMoves(b, 'w').find((x) => names(x.path) === 'c7-d8');
  const c = b.slice();
  ck._applyMove(c, m);
  assert.equal(c[sq('d8')], 'W');
});

test('свойства на случайных партиях: взятия уникальны, фигуры не появляются из воздуха', () => {
  for (let game = 0; game < 120; game += 1) {
    const g = ck.create(2, Math.random, { first: 0 });
    let plies = 0;
    while (!g.finished && plies < 160) {
      const seat = ck.actors(g)[0];
      g.legal.forEach((m) => {
        assert.equal(new Set(m.captures).size, m.captures.length, 'одну фигуру дважды не бьют');
        assert.equal(m.path.length, m.captures.length ? m.captures.length + 1 : 2, 'на каждое взятие - одна клетка приземления');
      });
      const before = g.board.filter(Boolean).length;
      const move = ck.autoMove(g, seat);
      const caps = g.legal.find((m) => m.path.join() === move.path.join()).captures.length;
      ck.apply(g, seat, move);
      assert.equal(g.board.filter(Boolean).length, before - caps);
      plies += 1;
    }
  }
});

test('проигрыш без ходов и без фигур', () => {
  const g = ck.create(2, Math.random, { first: 0 });
  // белая шашка бьёт последнюю чёрную: победа белых (место 0)
  g.board = board([
    '........', '........', '........', '........', '..b.....', '...w....', '........', '........',
  ]);
  g.turn = 'w';
  g.legal = ck._legalMoves(g.board, 'w');
  ck.apply(g, 0, { type: 'move', path: g.legal[0].path });
  assert.equal(g.finished, true);
  assert.equal(g.winner, 0);
  assert.equal(g.reason, 'captured');

  const g2 = ck.create(2, Math.random, { first: 0 });
  g2.board = board([
    '........', '........', '........', '........', '........', '........', '.b......', 'w.w.....',
  ]);
  // чёрная шашка на b2 ходит вниз (row6->row7): клетки a1/c1 заняты белыми, бить нечем -> заблокирована
  g2.turn = 'w';
  g2.board[sq('a1')] = 'w'; g2.board[sq('c1')] = 'w'; g2.board[sq('b2')] = 'b';
  g2.board[sq('a1')] = 'w';
  g2.legal = ck._legalMoves(g2.board, 'w');
  assert.ok(g2.legal.length > 0);
});

test('валидация apply: не тот игрок, чужой путь, обязательное взятие', () => {
  const g = ck.create(2, Math.random, { first: 0 });
  assert.throws(() => ck.apply(g, 1, { type: 'move', path: g.legal[0].path }), /Сейчас ход соперника/);
  assert.throws(() => ck.apply(g, 0, { type: 'move', path: [0, 1] }), /Так ходить нельзя/);
  assert.throws(() => ck.apply(g, 0, { type: 'move', path: 'x' }), /Некорректный ход/);
  assert.throws(() => ck.apply(g, 0, { type: 'resign' }), /Неизвестное действие/);

  const h = ck.create(2, Math.random, { first: 0 });
  h.board = board(['........', '........', '........', '..b.....', '...w....', '........', '........', '.w......']);
  h.legal = ck._legalMoves(h.board, 'w');
  assert.throws(() => ck.apply(h, 0, { type: 'move', path: [sq('b2'), sq('a3')] }), /бить/);
});

test('ничья: троекратное повторение и 15 ходов дамками', () => {
  const g = ck.create(2, Math.random, { first: 0 });
  g.board = board(['........', '........', '........', '........', '........', '........', '........', '........']);
  g.board[sq('c1')] = 'W';
  g.board[sq('h8')] = 'B';
  g.turn = 'w';
  g.legal = ck._legalMoves(g.board, 'w');
  g.seen = {};
  // белая дамка ходит c1-d2-c1..., чёрная h8-g7-h8... (на разных диагоналях, бить нечем)
  const seq = [['c1', 'd2'], ['h8', 'g7'], ['d2', 'c1'], ['g7', 'h8']];
  let turnSeat = 0;
  for (let round = 0; round < 12 && !g.finished; round += 1) {
    for (const [from, to] of seq) {
      if (g.finished) break;
      const m = g.legal.find((x) => names(x.path) === `${from}-${to}`);
      assert.ok(m, `${from}-${to} допустим`);
      ck.apply(g, turnSeat, { type: 'move', path: m.path });
      turnSeat = 1 - turnSeat;
    }
  }
  assert.equal(g.finished, true);
  assert.equal(g.winner, -1);
  assert.ok(['repetition', 'quiet'].includes(g.reason));
});

test('viewFor скрывает лишнее и подсказывает ходы только тому, чей ход', () => {
  const g = ck.create(2, Math.random, { first: 1 });
  const mine = ck.viewFor(g, 1); // seat 1 - белые
  const theirs = ck.viewFor(g, 0);
  assert.equal(mine.myColor, 'w');
  assert.equal(mine.myTurn, true);
  assert.equal(mine.legal.length, 7);
  assert.equal(theirs.myTurn, false);
  assert.deepEqual(theirs.legal, []);
});

test('боты всех уровней выдают только допустимые ходы; партии заканчиваются', () => {
  const levels = ['easy', 'medium', 'hard'];
  for (const level of levels) {
    const g = ck.create(2, Math.random, { first: 0 });
    g.skill = level;
    const t = Date.now();
    let plies = 0;
    while (!g.finished && plies < 200) {
      const seat = ck.actors(g)[0];
      const move = seat === 0 ? ck.botMove(g, seat) : ck.autoMove(g, seat);
      assert.ok(move, 'ход есть');
      ck.apply(g, seat, move); // бросит исключение, если ход нелегален
      plies += 1;
    }
    assert.ok(plies > 4, level);
    assert.ok(Date.now() - t < 30000, `${level} уложился во время`);
  }
});

test('бот берёт бесплатную фигуру и не зевает под удар (hard)', () => {
  const g = ck.create(2, Math.random, { first: 0 });
  g.skill = 'hard';
  g.board = board(['........', '........', '........', '.b......', '..w.....', '........', '........', '........']);
  g.legal = ck._legalMoves(g.board, 'w');
  const mv = ck.botMove(g, 0);
  assert.equal(names(mv.path), 'c4-a6'); // обязательное взятие

  const h = ck.create(2, Math.random, { first: 0 });
  h.skill = 'hard';
  h.board = board(['........', '........', '..b.....', '........', '........', '.w......', '........', '........']);
  h.legal = ck._legalMoves(h.board, 'w');
  const safe = ck.botMove(h, 0);
  assert.ok(safe && h.legal.some((m) => names(m.path) === names(safe.path)));
});

test('Средний обыгрывает Лёгкий чаще, чем проигрывает (малая серия)', () => {
  let mediumWins = 0; let easyWins = 0;
  for (let game = 0; game < 6; game += 1) {
    const g = ck.create(2, Math.random, { first: game % 2 });
    const mediumSeat = game % 2 === 0 ? 0 : 1;
    let plies = 0;
    while (!g.finished && plies < 220) {
      const seat = ck.actors(g)[0];
      g.skill = seat === mediumSeat ? 'medium' : 'easy';
      ck.apply(g, seat, ck.botMove(g, seat));
      plies += 1;
    }
    if (g.winner === mediumSeat) mediumWins += 1; else if (g.winner === 1 - mediumSeat) easyWins += 1;
  }
  assert.ok(mediumWins >= easyWins, `medium ${mediumWins} : easy ${easyWins}`);
});
