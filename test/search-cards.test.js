import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { readSearchCards, SEARCH_CARD } from '../src/page.js';

test('reads linked product titles and distinguishes ad placements from direct results', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.route('https://www.amazon.co.uk/s', route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: [
        '<main class="s-main-slot">',
        '<article data-component-type="s-search-result" data-asin="B0047BIWSK">',
        '<div data-cy="title-recipe">',
        '<div class="a-color-secondary"><h2>AeroPress</h2></div>',
        '<a href="/AeroPress-Original/dp/B0047BIWSK/ref=sr_1_1">',
        '<h2 aria-label="Original Coffee Press, French Press &amp; Espresso Style">Original Coffee Press</h2></a>',
        '<div class="a-row a-size-base a-color-secondary">Self-heating, USB-C charging for travel</div>',
        '</div><span class="a-price"><span class="a-offscreen">£39.89</span></span>',
        '<label class="s-coupon-checkbox-label">Voucher price <span class="s-coupon-tile-price-content"><span class="a-price"><span class="a-offscreen">£35.89</span></span></span></label>',
        '<div>Saving <span class="s-coupon-tile-price-content"><span class="a-price"><span class="a-offscreen">£4.00</span></span></span></div>',
        '<div data-cy="reviews-block"><i data-cy="reviews-ratings-slot"><span class="a-icon-alt">4.7 out of 5 stars</span></i>',
        '<a href="#customerReviews" aria-label="32,778 ratings">(32.7K)</a><span>5K+ bought</span></div>',
        '<div data-cy="delivery-recipe"><div data-cy="delivery-block">FREE delivery Today 14:00 - 18:00</div></div>',
        '</article>',
        '<article class="AdHolder" data-component-type="s-search-result" data-asin="B0D369CGVQ">',
        '<h2 aria-label="Sponsored Ad – AeroPress Go Plus"><a href="/dp/B0D369CGVQ">AeroPress Go Plus</a></h2></article>',
        '<article data-component-type="s-search-result" data-asin="B000LTOCSG">',
        '<h2>Paper Micro-Filters</h2><span aria-label="Sponsored"></span></article>',
        '<article data-component-type="s-search-result" data-asin="B07YVL8SF3">',
        '<a href="/redirect/example"><h2>AeroPress Go</h2></a></article>',
        '</main>',
      ].join(''),
    }));
    await page.goto('https://www.amazon.co.uk/s');
    const cards = await page.evaluate(readSearchCards, SEARCH_CARD);
    assert.deepEqual(cards.map(({ name, sponsored }) => [name, sponsored]), [
      ['Original Coffee Press, French Press & Espresso Style', false],
      ['AeroPress Go Plus', true],
      ['Paper Micro-Filters', true],
      ['AeroPress Go', null],
    ]);
    assert.equal(cards[0].brand, 'AeroPress');
    assert.equal(cards[0].name, 'Original Coffee Press, French Press & Espresso Style');
    assert.equal(cards[0].tagline, 'Self-heating, USB-C charging for travel');
    assert.equal(cards[1].brand, null);
    assert.equal(cards[1].tagline, null);
    assert.deepEqual(cards[0].prices, ['£39.89']);
    assert.equal(cards[0].voucherPrice, '£35.89');
    assert.equal(cards[0].rating, '4.7 out of 5 stars');
    assert.equal(cards[0].ratingCount, '32,778 ratings');
    assert.equal(cards[0].delivery, 'FREE delivery Today 14:00 - 18:00');
    assert.equal(cards[1].delivery, null);
  } finally {
    await browser.close();
  }
});
