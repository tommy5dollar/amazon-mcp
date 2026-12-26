import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AmazonBrowser } from '../src/amazon.js';
import { marketplaces } from '../src/marketplaces.js';
import { createServer } from '../src/tools.js';

test('sets an exact line quantity and removes only that line at zero', async () => {
  const market = marketplaces.GB;
  const basketUrl = market.origin + '/gp/cart/view.html';
  const editUrl = market.origin + '/gp/cart/test-edit';
  const asin = 'B0047BIWSK';
  const amazon = new AmazonBrowser({ cdpEndpoint: null });
  const server = createServer(amazon, market);
  const client = new Client({ name: 'basket-quantity-test', version: '1.0.0' });
  try {
    await amazon.connect();
    const records = new Map([
      ['first', { asin, quantity: 1 }],
      ['second', { asin, quantity: 2 }],
      ['third', { asin: 'B0DNJBSMW6', quantity: 2 }],
      ['saved', { asin: 'B079D9B82W', quantity: 1, saved: true }],
    ]);
    const changes = [];
    await amazon.context.route('**/*', route => route.abort());
    await amazon.context.route(basketUrl, route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<main id="sc-page-content"><div id="sc-active-cart">'
        + [...records].map(([id, line]) => '<div class="sc-list-item" data-itemid="' + id + '" data-asin="' + line.asin
          + '" data-itemtype="' + (line.saved ? 'saved' : 'active') + '" data-quantity="' + line.quantity
          + '"><span class="sc-product-title">Product</span>'
          + (id === 'third' ? '<button aria-label="Increase quantity" onclick="change(this.closest(\'div\'), 1)">+</button>'
            + '<button aria-label="Decrease quantity" onclick="change(this.closest(\'div\'), -1)">−</button>'
            : '<select name="quantity" onchange="change(this.closest(\'div\'), Number(this.value) - Number(this.closest(\'div\').dataset.quantity))">'
              + [1, 2, 3, 4].map(n => '<option value="' + n + '"' + (n === line.quantity ? ' selected' : '') + '>' + n + '</option>').join('')
              + '</select>')
          + '<input type="button" name="submit.delete.' + id + '" value="Remove" onclick="change(this.closest(\'div\'), -Number(this.closest(\'div\').dataset.quantity))"></div>').join('')
        + '</div></main><script>async function change(row, step) {const quantity = Number(row.dataset.quantity)+step;'
        + 'const response = await fetch("' + editUrl + '",{method:"POST",body: JSON.stringify({id:row.dataset.itemid,quantity})});'
        + 'if(response.ok){if(quantity===0)row.remove();else row.dataset.quantity=quantity;}}</script>',
    }));
    await amazon.context.route(editUrl, route => {
      const { id, quantity } = JSON.parse(route.request().postData());
      const line = records.get(id);
      assert.ok(line && !line.saved);
      changes.push([id, quantity]);
      if (quantity === 0) records.delete(id);
      else line.quantity = quantity;
      return route.fulfill({ status: 204 });
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const set = args => client.callTool({ name: 'amazon_set_basket_quantity', arguments: args });
    const view = await client.callTool({name:'amazon_view_basket', arguments:{}});
    assert.deepEqual(view.structuredContent.items.map(item => item.lineId), ['first', 'second', 'third']);

    const ambiguous = await set({ asin, quantity: 0 });
    assert.equal(ambiguous.isError, true);
    assert.equal(JSON.parse(ambiguous.content[0].text).code, 'basket_item_ambiguous');
    assert.deepEqual(changes, []);

    const updated = await set({ lineId: 'second', quantity: 4 });
    assert.equal(updated.structuredContent?.quantity, 4, JSON.stringify(updated.content));
    assert.equal(updated.structuredContent.previousQuantity, 2);
    assert.equal(updated.structuredContent.changed, true);
    assert.equal((await set({ lineId: 'second', quantity: 4 })).structuredContent.changed, false);
    assert.deepEqual(changes, [['second', 4]]);

    const stepped = await set({ lineId: 'third', quantity: 1 });
    assert.equal(stepped.structuredContent?.quantity, 1, JSON.stringify(stepped.content));

    const removed = await set({ lineId: 'second', quantity: 0 });
    assert.equal(removed.structuredContent?.quantity, 0, JSON.stringify(removed.content));
    assert.equal(removed.structuredContent.changed, true);
    assert.equal((await set({ lineId: 'second', quantity: 0 })).structuredContent.changed, false);
    assert.deepEqual(changes, [['second', 4], ['third', 1], ['second', 0]]);
    assert.equal(records.get('first').quantity, 1);
    assert.equal(records.get('saved').quantity, 1);
  } finally {
    await client.close();
    await server.close();
    await amazon.close();
  }
});
