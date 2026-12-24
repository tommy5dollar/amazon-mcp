import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AmazonBrowser } from '../src/amazon.js';
import { lookupPriceHistory } from '../src/price-history.js';

const asin = 'B0DNJBSMW6';
const url = 'https://uk.camelcamelcamel.com/product/' + asin;
const table = {
  updatesStopped: false,
  rows: [
    ['Amazon', '-', '-', '-', '-'],
    ['3rd Party New', '£135.99 (Dec 11, 2026)', '£189.99 (Jun 01, 2025)', '£169.99 (Dec 22, 2026)', '£164.96'],
  ],
};

test('parses dated history and preserves the third-party offer type', async () => {
  const page = {
    goto: async target => { assert.equal(target, url); return { ok: () => true }; },
    url: () => url,
    evaluate: async () => table,
  };
  const history = await lookupPriceHistory(page, asin);
  assert.equal(history.offers.length, 1);
  assert.equal(history.offers[0].type, 'third_party_new');
  assert.deepEqual(history.offers[0].lowest, {
    display: '£135.99', amount: 135.99, currency: 'GBP', date: 'Dec 11, 2026',
  });
  assert.equal(history.offers[0].average.amount, 164.96);
});

test('keeps live Amazon detail when history navigation fails', async () => {
  const amazon = new AmazonBrowser();
  amazon.withPage = async (target, kind, extract) => {
    const page = {
      evaluate: async () => ({ title: 'OutIn Fino', pageAsin: asin, price: '£169.99', selectedVariant: {} }),
      goto: async historyUrl => { assert.equal(historyUrl, url); throw new Error('Unavailable'); },
    };
    return extract(page, new URL(target));
  };
  const details = await amazon.details(asin);
  assert.equal(details.title, 'OutIn Fino');
  assert.equal(details.price.amount, 169.99);
  assert.equal(Object.hasOwn(details, 'priceHistory'), false);
});
