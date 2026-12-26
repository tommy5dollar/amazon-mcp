import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const queries = [
  { query: 'USB C charging cable 2m', limit: 1, details: true },
  { query: 'The Hobbit paperback', limit: 6, details: true },
  { query: 'women’s waterproof walking boots size 6', limit: 6, details: true },
  { query: 'LEGO Technic', limit: 5 },
  { query: 'stainless steel frying pan 28 cm', limit: 5, details: true },
  { query: 'café coffee beans', limit: 4 },
  { query: 'cat food chicken & rice 2kg', limit: 5 },
  { query: 'microSDXC 1 TB UHS-I', limit: 5 },
];

function assertPrice(price) {
  if (price === null) return;
  assert.ok(price.display);
  assert.ok(price.currency === 'GBP' || price.currency === null);
  assert.ok(price.amount === null || Number.isFinite(price.amount));
}

async function call(client, name, args) {
  const response = await client.callTool({ name, arguments: args }, undefined, { timeout: 70_000 });
  assert.ok(!response.isError, JSON.stringify(response.content));
  assert.ok(response.structuredContent, 'Tool should return structured MCP output');
  assert.deepEqual(JSON.parse(response.content[0].text), response.structuredContent);
  return response.structuredContent;
}

test('GB marketplace over MCP stdio', { timeout: 300_000 }, async t => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    env: { AMAZON_CHROME_MODE: 'headless', AMAZON_MARKETPLACE: 'GB' },
    args: [fileURLToPath(new URL('../src/server.js', import.meta.url))],
  });
  const client = new Client({ name: 'amazon-mcp-live-test', version: '1.0.0' });
  await client.connect(transport);
  t.after(() => client.close());

  await t.test('exposes the registered Amazon tools', async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name).sort(), ['amazon_add_to_basket', 'amazon_list_orders', 'amazon_order_details', 'amazon_product_details', 'amazon_search', 'amazon_search_orders', 'amazon_set_basket_quantity', 'amazon_view_basket']);
    for (const tool of tools) {
      assert.equal(tool.annotations.readOnlyHint, true);
      assert.ok(tool.outputSchema);
    }
  });

  await t.test('rejects invalid ASINs, blank queries zero limits and negative offsets', async () => {
    for (const [name, args] of [
      ['amazon_product_details', { asin: 'https://example.com/' }],
      ['amazon_search', { query: '   ' }],
      ['amazon_search', { query: 'pencils', limit: 0 }],
      ['amazon_search', { query: 'pencils', offset: -1 }],
    ]) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, true);
    }
  });

  for (const { query, limit, details } of queries) {
    let products;
    await t.test('search: ' + query, async t => {
      const result = await call(client, 'amazon_search', { query, limit });
      assert.equal(result.query, query);
      assert.equal(result.marketplace, 'amazon.co.uk');
      products = result.products;
      assert.ok(products.length > 0 && products.length <= limit);
      assert.equal(result.offset, 0);
      assert.ok(result.total >= products.length);
      assert.equal(result.nextOffset, result.total > limit ? limit : null);
      assert.equal(new Set(products.map(product => product.asin)).size, products.length);
      for (const product of products) {
        assert.match(product.asin, /^[A-Z0-9]{10}$/);
        assert.equal(product.url, 'https://www.amazon.co.uk/dp/' + product.asin);
        assert.ok(product.name);
        assertPrice(product.price);
        for (const option of product.priceOptions) assertPrice(option);
      }
      assert.ok(products.some(product => product.price || product.priceOptions.length));
      t.diagnostic(products.length + ' products, first ASIN ' + products[0].asin);
    });

    if (details && products?.length) {
      await t.test('product from search: ' + query, async t => {
        const matchingCard = products.find(product => product.price?.amount != null) ?? products[0];
        const product = await call(client, 'amazon_product_details', { asin: matchingCard.asin.toLowerCase() });
        assert.equal(product.requestedAsin, matchingCard.asin);
        assert.match(product.asin, /^[A-Z0-9]{10}$/);
        assert.equal(product.url, 'https://www.amazon.co.uk/dp/' + product.asin);
        assert.ok(product.title);
        assertPrice(product.price);
        assert.ok(product.rating === null || (product.rating >= 0 && product.rating <= 5));
        t.diagnostic(JSON.stringify({
          asin: product.asin, searchPrice: matchingCard.price?.display,
          detailPrice: product.price?.display, availability: product.availability,
          variant: product.selectedVariant,
        }));
      });
    }
  }

  await t.test('returns an empty list for an unmatched query', async () => {
    const query = 'zzqvxxp90946noblkwmcp';
    const result = await call(client, 'amazon_search', { query });
    assert.deepEqual(result.products, []);
  });

  await t.test('reports an invalid product separately from an empty search', async () => {
    const response = await client.callTool({ name: 'amazon_product_details', arguments: { asin: 'ZZZ000ZZZZ' } });
    assert.equal(response.isError, true);
    assert.equal(JSON.parse(response.content[0].text).code, 'product_not_found');
  });
});
