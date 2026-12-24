import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePrice, parseRating, parseRatingCount, productUrl } from '../src/normalize.js';

test('preserves the display and parses a single GBP price', () => {
  for (const [display, amount] of [['£6.61', 6.61], ['£1,249.00', 1249], ['£ 0.99', 0.99]]) {
    assert.deepEqual(parsePrice(display), { display, amount, currency: 'GBP' });
  }
});

test('preserves ambiguous prices without turning them into single amounts', () => {
  for (const display of ['£3.99–£12.99', 'From £4.00', '£1.65 / unit', '£1,2.00']) {
    assert.deepEqual(parsePrice(display), { display, amount: null, currency: 'GBP' });
  }
  assert.deepEqual(parsePrice('See options'), { display: 'See options', amount: null, currency: null });
});

test('reads ratings and rating counts in Amazon UK formats', () => {
  assert.equal(parseRating('4.4 out of 5 stars'), 4.4);
  assert.equal(parseRating('5 out of 5 stars'), 5);
  assert.equal(parseRating('9 out of 5 stars'), null);
  assert.equal(parseRating(null), null);
  assert.equal(parseRatingCount('(23,426)'), 23426);
  assert.equal(parseRatingCount('2,006 global ratings'), 2006);
  assert.equal(parseRatingCount('1 rating'), 1);
  assert.equal(parseRatingCount('9,00'), null);
  assert.equal(parseRatingCount(null), null);
});

test('builds a clean Amazon UK product URL', () => {
  assert.equal(productUrl('B0CHYN66FD'), 'https://www.amazon.co.uk/dp/B0CHYN66FD');
});
