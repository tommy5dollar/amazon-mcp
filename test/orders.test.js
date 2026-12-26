import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AmazonBrowser } from '../src/amazon.js';
import { marketplaces } from '../src/marketplaces.js';
import { createServer } from '../src/tools.js';

test('lists order items, uses Amazon search, and reads one order without exposing account details', async () => {
  const market = marketplaces.GB;
  const amazon = new AmazonBrowser({ cdpEndpoint: null });
  const server = createServer(amazon, market);
  const client = new Client({ name: 'order-history-test', version: '1.0.0' });
  const orderId = '000-0000000-0000001';
  const requests = [];
  const visibleItem = '<div class="shipment"><span class="delivery-box__primary-text">Delivered</span>'
    + '<div class="a-fixed-left-grid"><a class="yohtmlc-product-title" href="/dp/B0047BIWSK?ref=test">Coffee press</a>'
    + '<span class="item-view-qty">Qty: 2</span></div></div>';
  const cancelled = '<div class="shipment"><span class="delivery-box__primary-text">Cancelled</span>'
    + '<div class="a-fixed-left-grid"><span class="yohtmlc-product-title">Discontinued item</span></div></div>';
  const card = '<div class="order-header"><div><span>Order placed</span><span>10 December 2026</span></div>'
    + '<div><span>Total</span><span>£39.89</span></div><span>PRIVATE_RECIPIENT</span></div>'
    + '<a href="/gp/your-account/order-details?orderID=' + orderId + '">Order details</a>'
    + '<div>PRIVATE_ADDRESS PRIVATE_PAYMENT PRIVATE_TRACKING</div>';

  try {
    await amazon.connect();
    await amazon.context.route('**/*', route => route.abort());
    await amazon.context.route(url => url.origin === market.origin, route => {
      const request = route.request();
      const url = new URL(request.url());
      assert.equal(request.method(), 'GET');
      requests.push(url.pathname);
      let body;
      if (url.pathname === '/your-orders/search') {
        assert.equal(url.searchParams.get('search'), 'coffee');
        body = '<main id="ordersContainer"><section class="order-card">' + card + visibleItem + '</section></main>';
      } else if (url.pathname === '/gp/your-account/order-details') {
        if (url.searchParams.get('orderID') !== orderId) {
          body = '<main id="orderDetails"><p>Order unavailable</p></main>';
        } else {
          body = '<main id="orderDetails">' + card + visibleItem + cancelled + '</main>';
        }
      } else if (url.pathname === '/your-orders/orders') {
        if (url.searchParams.has('timeFilter')) assert.equal(url.searchParams.get('timeFilter'), 'year-2026');
        const offset = url.searchParams.get('startIndex');
        body = '<main id="ordersContainer"><form action="/your-orders/search" method="get">'
          + '<input id="searchOrdersInput" name="search"></form>'
          + (offset ? '<p>No orders found.</p>' : '<section class="order-card">' + card + visibleItem + cancelled
            + '</section><ul class="a-pagination"><li class="a-last"><a href="/your-orders/orders?startIndex=10">Next</a></li></ul>')
          + '</main>';
      } else {
        throw new Error('Unexpected navigation to ' + url.pathname);
      }
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body });
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const call = (name, args) => client.callTool({ name, arguments: args });

    const list = await call('amazon_list_orders', { year: 2026 });
    const response = list.structuredContent;
    assert.equal(list.isError, undefined, JSON.stringify(list.content));
    assert.equal(response.nextOffset, 10);
    assert.equal(response.orders[0].date, '10 December 2026');
    assert.equal(response.orders[0].total.amount, 39.89);
    assert.deepEqual(response.orders[0].items, [
      { title: 'Coffee press', asin: 'B0047BIWSK', url: 'https://www.amazon.co.uk/dp/B0047BIWSK', status: 'Delivered', quantity: 2 },
      { title: 'Discontinued item', asin: null, url: null, status: 'Cancelled', quantity: null },
    ]);
    assert.doesNotMatch(JSON.stringify(list), /PRIVATE_|ref=test/);

    const second = await call('amazon_list_orders', { offset: 10 });
    assert.deepEqual(second.structuredContent.orders, []);
    assert.equal(second.structuredContent.nextOffset, null);
    const search = await call('amazon_search_orders', { query: 'coffee' });
    assert.equal(search.structuredContent.orders[0].items.length, 1);
    assert.ok(requests.includes('/your-orders/search'));

    const details = await call('amazon_order_details', { orderId });
    assert.equal(details.structuredContent.orderId, orderId);
    assert.equal(details.structuredContent.items.length, 2);
    assert.doesNotMatch(JSON.stringify(details), /PRIVATE_/);
    const missing = await call('amazon_order_details', { orderId: '000-0000000-0000002' });
    assert.equal(missing.isError, true);
  } finally {
    await client.close();
    await server.close();
    await amazon.close();
  }
});
