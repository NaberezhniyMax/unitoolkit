const test = require('node:test');
const assert = require('node:assert/strict');
const { overlayPosition, WATERMARK_POSITIONS } = require('../src/bot/tools/media/common/mediaUtils');

test('правый нижний угол - по умолчанию и для неизвестных значений', () => {
  assert.equal(overlayPosition(undefined), 'W-w-24:H-h-24');
  assert.equal(overlayPosition('nonsense'), 'W-w-24:H-h-24');
});

test('все 9 положений дают разные выражения', () => {
  const all = WATERMARK_POSITIONS.map(overlayPosition);
  assert.equal(new Set(all).size, 9);
  assert.equal(overlayPosition('mc'), '(W-w)/2:(H-h)/2');
  assert.equal(overlayPosition('tl'), '24:24');
});
