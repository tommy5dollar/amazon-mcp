import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/tools.js';
import { AmazonBrowser } from '../src/amazon.js';
import { marketplaces, productFromUrl } from '../src/marketplaces.js';
import { parsePrice, parseRating, parseRatingCount } from '../src/normalize.js';
import { lookupPriceHistory } from '../src/price-history.js';

test('normalizes local prices and ratings without changing the display', () => {
  for (const [code, display, amount, currency] of [
    ['GB', '£1,234.56', 1234.56, 'GBP'],
    ['JP', 'GBP 7.17', 7.17, 'GBP'],
    ['DE', 'CHF 24.99', 24.99, 'CHF'],
    ['US', '$1,234.56', 1234.56, 'USD'],
    ['CA', 'CA$24.99', 24.99, 'CAD'],
    ['AU', 'A$24.99', 24.99, 'AUD'],
    ['DE', '1.234,56 €', 1234.56, 'EUR'],
    ['FR', '1 234,56 €', 1234.56, 'EUR'],
    ['ES', '21,99 €', 21.99, 'EUR'],
    ['JP', '￥2,499', 2499, 'JPY'],
  ]) {
    assert.deepEqual(parsePrice(display, marketplaces[code]), { display, amount, currency });
  }
  assert.equal(parseRating('4,7 von 5 Sternen'), 4.7);
  assert.equal(parseRating('5つ星のうち4.7'), 4.7);
  assert.equal(parseRatingCount('4.571 Bewertungen', marketplaces.DE), 4571);
  assert.equal(parseRatingCount('2 104 évaluations', marketplaces.FR), 2104);
});

test('accepts known product hosts and rejects lookalikes and arbitrary URLs', () => {
  assert.equal(productFromUrl('https://amazon.de/something/dp/B0047BIWSK?tag=test').marketplace, marketplaces.DE);
  for (const url of ['https://amazon.de.example/dp/B0047BIWSK', 'https://amazon.de@example.com/dp/B0047BIWSK',
    'https://www.amazon.de:9000/dp/B0047BIWSK', 'https://www.amazon.de/s?k=coffee']) {
    assert.equal(productFromUrl(url), null);
  }
});

test('routes a default search, an explicit override, and a marketplace inferred from the product URL', async () => {
  const amazon = new AmazonBrowser();
  const visited = [];
  amazon.withPage = async (url, kind, extract) => {
    const finalUrl = new URL(url);
    visited.push(finalUrl.hostname);
    const mockPage = {
      evaluate: async () => kind === 'search'
        ? [{ asin: 'B0047BIWSK', name: 'Coffee press', prices: [finalUrl.hostname.endsWith('.de') ? '39,99 €' : '$40.00'], sponsored: false }]
        : { title: 'Coffee press', pageAsin: 'B0047BIWSK', price: '39,99 €', selectedVariant: {}, availability: null },
    };
    return extract(mockPage, finalUrl, 'ready');
  };
  const server = createServer(amazon, marketplaces.US);
  const client = new Client({ name: 'marketplace-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const call = (name, args) => client.callTool({ name, arguments: args });
    const defaultSearch = await call('amazon_search', { query: 'coffee' });
    assert.equal(defaultSearch.structuredContent.marketplace, 'amazon.com');
    assert.equal(defaultSearch.structuredContent.products[0].price.currency, 'USD');
    const override = await call('amazon_search', { query: 'coffee', marketplace: 'DE' });
    assert.equal(override.structuredContent.marketplace, 'amazon.de');
    assert.equal(override.structuredContent.products[0].price.amount, 39.99);
    const details = await call('amazon_product_details', { url: 'https://amazon.de/dp/B0047BIWSK' });
    assert.equal(details.structuredContent.marketplace, 'amazon.de');
    assert.equal(details.structuredContent.price.currency, 'EUR');
    const conflict = await call('amazon_product_details', { url: 'https://amazon.de/dp/B0047BIWSK', marketplace: 'GB' });
    assert.equal(conflict.isError, true);
    assert.deepEqual(visited, ['www.amazon.com', 'www.amazon.de', 'www.amazon.de']);
  } finally {
    await client.close();
    await server.close();
  }
});

test('price history uses the matching marketplace and skips unsupported hosts', async () => {
  const urls = [];
  const page = { goto: async url => { urls.push(url); return { ok: () => false }; } };
  assert.equal(await lookupPriceHistory(page, 'B0047BIWSK', marketplaces.US), null);
  assert.equal(await lookupPriceHistory(page, 'B0047BIWSK', marketplaces.DE), null);
  assert.deepEqual(urls, ['https://camelcamelcamel.com/product/B0047BIWSK']);
});

test('the setup guide lists every supported marketplace with its country code', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  const rows = [...readme.matchAll(/\| [^|\r\n]+ · `([^`]+)` \| `([A-Z]{2})` \|/g)]
    .map(([, domain, code]) => [code, domain]);
  assert.equal(rows.length, Object.keys(marketplaces).length);
  assert.deepEqual(Object.fromEntries(rows), Object.fromEntries(
    Object.values(marketplaces).map(({ code, domain }) => [code, domain]),
  ));
});