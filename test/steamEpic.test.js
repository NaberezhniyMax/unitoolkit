process.env.DB_PATH = require('path').join(require('os').tmpdir(), 'test-toolkit.db');
require('fs').rmSync(process.env.DB_PATH, { force: true });
const assert = require('assert');
const { parseSearchRows } = require(require('path').join(__dirname, '..', 'src/bot/tools/fun/steamSales.js'));
const html = `
<a href="https://store.steampowered.com/app/1245620/ELDEN_RING/?snr=1_7_7" data-ds-appid="1245620" class="search_result_row ds_collapse_flag ">
 <div class="responsive_search_name_combined"><div class="col search_name ellipsis"><span class="title">ELDEN RING &amp; Co</span></div>
 <div class="col search_price_discount_combined responsive_secondrow" data-price-final="2999">
  <div class="col search_discount responsive_secondrow"><span>-50%</span></div>
  <div class="discount_block search_discount_block" data-price-final="2999" data-bundlediscount="0" data-discount="50"><div class="discount_pct">-50%</div><div class="discount_prices"><div class="discount_original_price">$59.99</div><div class="discount_final_price">$29.99</div></div></div></div></div></a>
<a href="https://store.steampowered.com/app/10/CS/?snr=1" data-ds-appid="10" class="search_result_row ds_collapse_flag "><span class="title">Free Game</span>
 <div class="discount_block no_discount search_discount_block" data-price-final="0" data-discount="0"><div class="discount_prices"><div class="discount_final_price free">Free</div></div></div></a>
<a href="https://store.steampowered.com/app/11/X/" class="search_result_row"><span class="title">No price yet</span></a>
<a href="https://store.steampowered.com/about/" class="other">skip</a>`;
const rows = parseSearchRows(html);
console.log(rows);
assert.equal(rows.length, 3); assert.equal(rows[0].priceNum, 29.99); assert.equal(rows[0].discount, 50); assert.equal(rows[0].oldPrice, '$59.99');
assert.equal(rows[1].free, true); assert.equal(rows[2].priceNum, null);

const { sortItems } = require(require('path').join(__dirname, '..', 'src/web/viewData.js'));
const s = sortItems(rows, 'priceAsc').map(r => r.title); console.log(s);
assert.deepEqual(s, ['Free Game','ELDEN RING & Co','No price yet']);
assert.deepEqual(sortItems(rows, 'priceDesc').map(r=>r.title), ['ELDEN RING & Co','Free Game','No price yet']);

// watcher
const store = require(require('path').join(__dirname, '..', 'src/utils/epicSubscriptionStore.js'));
const { checkOnce } = require(require('path').join(__dirname, '..', 'src/services/epicFreeWatcher.js'));
(async () => {
  store.subscribe(1); store.subscribe(2); store.subscribe(3);
  const sent = [];
  const bot = { telegram: { sendMessage: async (id, text, extra) => { if (id === 2) { const e = new Error('Forbidden: bot was blocked by the user'); e.response = { error_code: 403, description: e.message }; throw e; } sent.push([id, text.split('\n')[2]]); } } };
  let offers = [{ key: 'a:1', title: 'Game A', endDate: '2026-12-20T16:00:00.000Z', url: 'https://store.epicgames.com/p/a' }];
  let r = await checkOnce(bot, async () => offers); console.log('first', r); assert.equal(r.baseline, 1); assert.equal(sent.length, 0);
  r = await checkOnce(bot, async () => offers); console.log('same', r); assert.equal(r.notified.length, 0);
  offers = [...offers, { key: 'b:2', title: 'Game B', endDate: '2026-12-27T16:00:00.000Z', url: 'https://store.epicgames.com/p/b' }];
  r = await checkOnce(bot, async () => offers); console.log('new', JSON.stringify(r), sent);
  assert.equal(sent.length, 2); assert.deepEqual(store.listSubscriberIds(), [1,3]);
  r = await checkOnce(bot, async () => offers); assert.equal(r.notified.length, 0);
  console.log('ALL OK');
})();
