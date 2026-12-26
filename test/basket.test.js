import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { AmazonBrowser } from '../src/amazon.js';
import { readBasket } from '../src/basket.js';
import { pageState } from '../src/page.js';
import { marketplaces } from '../src/marketplaces.js';

test('reads selected and unselected basket lines, excluding saved products', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent([
      '<div id="sc-active-cart">',
      '<div class="sc-list-item" data-asin="B0047BIWSK" data-itemid="line-1" data-itemtype="active" data-quantity="2">',
      '<span class="sc-product-title">Coffee press</span><span class="sc-product-price">€23,99</span>',
      '<input type="checkbox" name="selected-first" checked></div>',
      '<div class="sc-list-item" data-asin="B0DNJBSMW6" data-itemtype="active">',
      '<span class="sc-product-title">Coffee grinder</span>',
      '<select name="quantity"><option selected value="3">3</option></select><input type="checkbox" name="selected-second"></div>',
      '<div class="sc-list-item" data-asin="B079D9B82W" data-itemtype="saved"><span class="sc-product-title">Saved</span></div>',
      '<div class="sc-list-item" data-asin="B079D9B82W" data-itemtype="active" data-removed="true"><span class="sc-product-title">Removed</span></div>',
      '<div id="sc-subtotal-amount-activecart">€47,98</div></div>',
      '<div id="sc-saved-cart"><div class="sc-list-item" data-asin="B0C6KVJ9C3"><span class="sc-product-title">Saved elsewhere</span></div></div>',
    ].join(''));
    assert.equal(await page.evaluate(pageState, { kind: 'basket' }), 'ready');
    const basket = await page.evaluate(readBasket);
    assert.deepEqual(basket, {
      items: [
        { asin: 'B0047BIWSK', lineId: 'line-1', title: 'Coffee press', quantity: 2, selected: true, price: '€23,99' },
        { asin: 'B0DNJBSMW6', lineId: null, title: 'Coffee grinder', quantity: 3, selected: false, price: null },
      ],
      subtotal: '€47,98',
    });

    const amazon = new AmazonBrowser();
    amazon.withPage = async (url, kind, extract) => {
      assert.equal(url, 'https://www.amazon.de/gp/cart/view.html');
      assert.equal(kind, 'basket');
      return extract(page, new URL(url), 'ready');
    };
    const result = await amazon.basket(marketplaces.DE);
    assert.deepEqual(result.subtotal, { display: '€47,98', amount: 47.98, currency: 'EUR' });
    assert.equal(result.items[0].url, 'https://www.amazon.de/dp/B0047BIWSK');

    await page.setContent('<div id="sc-active-cart"><div id="sc-empty-cart">Your basket is empty.</div></div>');
    assert.equal(await page.evaluate(pageState, { kind: 'basket' }), 'empty');
    assert.deepEqual(await page.evaluate(readBasket), { items: [], subtotal: null });

    // Signed-in baskets can have a hidden active form alongside the saved-for-later list.
    await page.setContent([
      '<main id="sc-page-content"><h2>Your Amazon Basket is empty.</h2>',
      '<div id="sc-active-cart"><form id="activeCartViewForm" hidden></form></div>',
      '<div id="sc-saved-cart"><div class="sc-list-item" data-asin="B0047BIWSK" data-itemtype="saved">',
      '<span class="sc-product-title">Saved item</span></div></div></main>',
    ].join(''));
    assert.equal(await page.evaluate(pageState, { kind: 'basket' }), 'empty');
    assert.deepEqual(await page.evaluate(readBasket), { items: [], subtotal: null });

    await page.setContent('<main id="sc-page-content"><p>Your basket is empty.</p></main>');
    assert.equal(await page.evaluate(pageState, { kind: 'basket' }), null);
  } finally {
    await browser.close();
  }
});
