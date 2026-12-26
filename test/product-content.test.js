import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { readProduct } from '../src/page.js';

test('reads arbitrary product groups, stable text sections and main gallery links', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    await page.setContent([
      '<h1 id="productTitle">Test listing</h1>',
      '<div id="feature-bullets"><ul><li><span class="a-list-item">Dual voltage</span></li></ul></div>',
      '<div id="productDescription">Description of the selected item.</div>',
      '<div id="productDetails_feature_div">',
      '<div class="a-expander-container"><h3 class="a-expander-prompt">Fabric treatments</h3>',
      '<div><table><tr><th>Finish</th><td>Waxed</td></tr><tr><th>Finish</th><td>Waxed</td></tr></table></div></div>',
      '<h3>Technical Details</h3><table><tr><th>Weight</th><td>200 g</td></tr></table>',
      '</div>',
      '<div id="detailBullets_feature_div"><ul><li><span class="a-list-item"><span>Publisher :</span><span>Example Press</span></span></li></ul></div>',
      '<div id="imgTagWrapperId"><img id="landingImage" src="https://m.media-amazon.com/images/I/main._AC_SL1000_.jpg"></div>',
      '<div id="altImages"><ul><li class="item"><img src="https://m.media-amazon.com/images/I/main._AC_US40_.jpg"></li>',
      '<li class="item"><img src="https://m.media-amazon.com/images/I/side._AC_US40_.jpg"></li><li class="item videoThumbnail"><img src="https://m.media-amazon.com/images/I/video.jpg"></li></ul></div>',
      '<div id="main-image-container"><ul><li class="image"><img data-a-dynamic-image=\'{"https://images-eu.ssl-images-amazon.com/images/I/detail._SX300_.jpg":[300,300],"https://images-eu.ssl-images-amazon.com/images/I/detail._SX900_.jpg":[900,900]}\'></li></ul></div>',
      '<div id="aplus_feature_div"><img src="https://m.media-amazon.com/images/I/manufacturer.jpg"></div>',
    ].join(''));
    const product = await page.evaluate(readProduct);
    assert.deepEqual(product.aboutThisItem, ['Dual voltage']);
    assert.equal(product.productDescription, 'Description of the selected item.');
    assert.deepEqual(product.productInformation, [
      { heading: 'Fabric treatments', entries: [{ label: 'Finish', value: 'Waxed' }] },
      { heading: 'Technical Details', entries: [{ label: 'Weight', value: '200 g' }] },
      { heading: 'Product details', entries: [{ label: 'Publisher', value: 'Example Press' }] },
    ]);
    assert.deepEqual(product.images, [
      'https://m.media-amazon.com/images/I/main._AC_SL1000_.jpg',
      'https://images-eu.ssl-images-amazon.com/images/I/detail._SX900_.jpg',
      'https://m.media-amazon.com/images/I/side.jpg',
    ]);
  } finally {
    await browser.close();
  }
});

test('keeps offer fields scoped to the selected offer and media in separate groups', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    const productUrl = 'https://www.amazon.de/dp/B0047BIWSK';
    await page.route(productUrl, route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: [
        '<h1 id="productTitle">Test listing</h1>',
        '<div id="buyBoxAccordion">',
        '<div id="usedAccordionRow" data-a-accordion-row-name="used"><div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">£2.18</span></span></div>',
        '<div id="merchantInfoFeature_feature_div">Sold by Used Store</div><div id="availability">Out of stock</div></div>',
        '<div class="a-accordion-active" data-a-accordion-row-name="new"><div>Buy New</div><div id="desktop_qualifiedBuyBox">',
        '<div id="corePriceDisplay_desktop_feature_div"><span class="a-price"><span class="a-offscreen">£8.35</span></span></div>',
        '<div id="merchantInfoFeature_feature_div" hidden>Sold by <span>Book Shop</span></div>',
        '<div id="fulfillerInfoFeature_feature_div">Dispatches from <span>Amazon</span></div>',
        '<div id="availability"><span>In stock</span></div>',
        '<div id="mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE">£1.50 delivery Friday Details</div>',
        '<div id="couponFeature">Voucher price £7.35</div></div></div></div>',
        '<div id="aplus_feature_div"><div><h2>From the manufacturer</h2><div>Designed for the workshop.',
        '<img src="https://m.media-amazon.com/images/I/manufacturer.jpg"></div></div></div>',
        '<div id="ive-videos-for-this-product-widget_feature_div">',
        '<span class="example_vseProfileDescriptor_x" aria-label="Video description"></span><video></video>',
        '<a href="https://www.amazon.de/vdp/example"><img src="https://m.media-amazon.com/images/I/poster.jpg" alt="Product demo"></a></div>',
      ].join(''),
    }));
    await page.goto(productUrl);
    const product = await page.evaluate(readProduct);
    assert.equal(product.price, '£8.35');
    assert.equal(product.soldBy, 'Book Shop');
    assert.equal(product.dispatchedBy, 'Amazon');
    assert.equal(product.condition, 'Buy New');
    assert.equal(product.availability, 'In stock');
    assert.deepEqual(product.delivery, ['£1.50 delivery Friday']);
    assert.equal(product.voucherPrice, '£7.35');
    assert.deepEqual(product.manufacturerContent, [{
      heading: 'From the manufacturer', text: 'Designed for the workshop.',
      images: ['https://m.media-amazon.com/images/I/manufacturer.jpg'],
    }]);
    assert.deepEqual(product.videos, [{ title: 'Video description', thumbnail: null, url: null }, {
      title: 'Product demo', thumbnail: 'https://m.media-amazon.com/images/I/poster.jpg',
      url: 'https://www.amazon.de/vdp/example',
    }]);
    assert.deepEqual(product.images, []);
  } finally {
    await browser.close();
  }
});
