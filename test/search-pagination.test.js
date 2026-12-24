import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AmazonBrowser } from '../src/amazon.js';

const cards = Array.from({ length: 60 }, (_, index) => ({
  asin: 'B' + String(index).padStart(9, '0'),
  name: 'Product ' + index,
  prices: [],
  sponsored: false,
}));
const amazon = new AmazonBrowser();
amazon.withPage = async (_url, _kind, extract) => extract({
  evaluate: async () => [{ asin: 'invalid', name: 'Skip' }, cards[0], ...cards],
}, null, 'ready');

test('returns the entire deduplicated first page by default', async () => {
  const result = await amazon.search('test');
  assert.equal(result.offset, 0);
  assert.equal(result.total, 60);
  assert.equal(result.nextOffset, null);
  assert.deepEqual(result.products.map(product => product.asin), cards.map(card => card.asin));
});

test('slices usable results and reports whether another slice is available', async () => {
  const result = await amazon.search('test', { offset: 24, limit: 25 });
  assert.equal(result.offset, 24);
  assert.equal(result.total, 60);
  assert.equal(result.nextOffset, 49);
  assert.equal(result.products.length, 25);
  assert.equal(result.products[0].asin, cards[24].asin);

  const tail = await amazon.search('test', { offset: 49 });
  assert.equal(tail.products.length, 11);
  assert.equal(tail.nextOffset, null);

  const pastEnd = await amazon.search('test', { offset: 65, limit: 10 });
  assert.deepEqual(pastEnd.products, []);
  assert.equal(pastEnd.total, 60);
  assert.equal(pastEnd.nextOffset, null);
});
