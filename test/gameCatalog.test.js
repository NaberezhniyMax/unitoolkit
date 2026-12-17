const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DB_PATH = path.join(os.tmpdir(), `game-catalog-${process.pid}.db`);

const gameFlags = require('../src/utils/gameFlags');

test('в каталоге Mini App есть Crash, Покер и Шашки', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src/web/public/js/games.js'), 'utf8');
  assert.match(source, /id:\s*'poker'/);
  assert.match(source, /id:\s*'crash'/);
  assert.match(source, /id:\s*'ck'/);
  assert.match(source, /renderCheckers/);
  assert.match(source, /renderPoker/);
  assert.match(source, /renderCrash/);
});

test('новые игры включены по умолчанию и могут отключаться админкой', () => {
  assert.equal(gameFlags.isGameEnabled('poker'), true);
  assert.equal(gameFlags.isGameEnabled('crash'), true);
  assert.equal(gameFlags.isGameEnabled('checkers'), true);

  gameFlags.setToolEnabled('games:poker', false);

  assert.equal(gameFlags.isGameEnabled('poker'), false);
  assert.deepEqual(gameFlags.disabledGames(), ['poker']);

  gameFlags.setToolEnabled('games:poker', true);
});
