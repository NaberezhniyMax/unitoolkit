const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSearchRows, CURRENCIES } = require('../src/bot/tools/fun/steamSales');
const { sortItems } = require('../src/web/viewData');

const row = (title, cents, discount = 0) => `<a href="https://store.steampowered.com/app/1/x" class="search_result_row">
  <span class="title">${title}</span><div data-price-final="${cents}" data-discount="${discount ? `-${discount}` : 0}"></div>
  <div class="discount_final_price">₴${cents / 100}</div></a>`;

test('разбор поиска Steam: цена в центах и символ валюты', () => {
  const [item] = parseSearchRows(row('Game', 19900, 50), '₴');
  assert.equal(item.title, 'Game');
  assert.equal(item.priceNum, 199);
  assert.equal(item.discount, 50);
});

test('валюты: гривна и доллар', () => {
  assert.equal(CURRENCIES.uah.cc, 'ua');
  assert.equal(CURRENCIES.usd.cc, 'us');
});

test('сортировка по цене в обе стороны, позиции без цены - в конце', () => {
  const items = [{ title: 'a', priceNum: 30 }, { title: 'b', priceNum: null }, { title: 'c', priceNum: 10 }, { title: 'd', priceNum: 20 }];
  assert.deepEqual(sortItems(items, 'priceAsc').map((i) => i.title), ['c', 'd', 'a', 'b']);
  assert.deepEqual(sortItems(items, 'priceDesc').map((i) => i.title), ['a', 'd', 'c', 'b']);
});
