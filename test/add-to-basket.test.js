import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AmazonBrowser } from '../src/amazon.js';
import { marketplaces } from '../src/marketplaces.js';

const marketplace = marketplaces.GB;
const asin = 'B0047BIWSK';
const listing = marketplace.origin + '/dp/' + asin;
const basket = marketplace.origin + '/gp/cart/view.html';
const post = marketplace.origin + '/gp/product/handle-buy-box';

test('adds the requested quantity once and verifies the basket, without entering checkout', async () => {
  const amazon = new AmazonBrowser({ cdpEndpoint: null });
  try {
    await amazon.connect();
    let count = 1;
    let submissions = 0;
    let formAsin = asin;
    let update = true;
    const html = (route, body) => route.fulfill({ contentType: 'text/html; charset=utf-8', body });
    await amazon.context.route('**/*', route => route.abort());
    await amazon.context.route(basket, route => html(route,
      '<div id="sc-active-cart"><div class="sc-list-item" data-asin="' + asin
      + '" data-quantity="' + count + '"><span class="sc-product-title">Coffee press</span></div></div>',
    ));
    await amazon.context.route(listing, route => html(route,
      '<h1 id="productTitle">Coffee press</h1><div id="qualifiedBuybox">'
      + '<div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">£25.00</span></span></div>'
      + '<div id="merchantInfoFeature_feature_div">Sold by Test Shop</div>'
      + '<form method="post" action="' + post + '"><input type="hidden" id="ASIN" name="ASIN" value="' + formAsin
      + '"><select name="quantity"><option value="1">1</option><option value="2">2</option></select>'
      + '<input type="submit" id="add-to-cart-button" name="submit.add-to-cart" value="Add to Basket">'
      + '<input type="submit" id="buy-now-button" name="submit.buy-now" value="Buy Now"></form></div>',
    ));
    await amazon.context.route(post, async route => {
      const fields = new URLSearchParams(route.request().postData());
      assert.equal(route.request().method(), 'POST');
      assert.equal(fields.get('submit.add-to-cart'), 'Add to Basket');
      assert.equal(fields.has('submit.buy-now'), false);
      submissions++;
      if (update) count += Number(fields.get('quantity'));
      await html(route, '<h1>Added to Basket</h1>');
    });

    await assert.rejects(
      amazon.addToBasket(asin, marketplace, { expectedPrice: { amount: 24, currency: 'GBP' } }),
      { code: 'offer_changed' },
    );
    await assert.rejects(
      amazon.addToBasket(asin, marketplace, { expectedSoldBy: 'Other Shop' }),
      { code: 'offer_changed' },
    );
    formAsin = 'B0DNJBSMW6';
    await assert.rejects(amazon.addToBasket(asin, marketplace), { code: 'variant_changed' });
    formAsin = asin;
    assert.equal(submissions, 0);

    const result = await amazon.addToBasket(asin, marketplace, {
      quantity: 2, expectedPrice: { amount: 25, currency: 'GBP' }, expectedSoldBy: 'Test Shop',
    });
    assert.equal(result.addedQuantity, 2);
    assert.equal(result.basketQuantity, 3);
    assert.equal(submissions, 1);

    update = false;
    await assert.rejects(amazon.addToBasket(asin, marketplace), { code: 'basket_update_unverified' });
    assert.equal(submissions, 2, 'An unverified response should not retry the add');
  } finally {
    await amazon.close();
  }
});
