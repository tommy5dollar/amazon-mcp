import { setTimeout as delay } from 'node:timers/promises';
import { chromium, errors } from 'playwright';
import { ASIN, parseDeliveryCharge, parsePrice, parseRating, parseRatingCount, productUrl, ratingCountSuffix } from './normalize.js';
import { defaultMarketplace, ownedOrigins, productAsinFromPath } from './marketplaces.js';
import { BASKET_PATH, readBasket } from './basket.js';
import { lookupPriceHistory } from './price-history.js';
import { SEARCH_CARD, pageState, readProduct, readSearchCards } from './page.js';

export class AmazonError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function navigate(page, url, kind) {
  for (const attempt of [0, 1]) {
    let response;
    try {
      response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    } catch (error) {
      const code = error instanceof errors.TimeoutError ? 'timeout' : 'network_error';
      throw new AmazonError(code, 'Could not load Amazon.');
    }

    if (attempt === 1 || new URL(page.url()).origin !== new URL(url).origin) return response;
    const status = response?.status();
    if (status === 403 || status === 429) return response;

    const state = await page.evaluate(pageState, { kind, searchCard: SEARCH_CARD }).catch(() => null);
    if (state === 'challenge') {
      throw new AmazonError('challenge_required', 'Amazon requested browser verification.');
    }
    if (status !== 503 && state !== 'unavailable') return response;

    const retryAfter = await response?.headerValue('retry-after');
    const wait = retryAfter == null ? 1_500 : /^\d+$/.test(retryAfter)
      ? Number(retryAfter) * 1_000
      : Date.parse(retryAfter) - Date.now();
    if (!Number.isFinite(wait) || wait > 2_000) return response;
    await delay(Math.max(1_000, wait));
  }
}

export class AmazonBrowser {
  browser;
  context;
  pending = Promise.resolve();
  attachedPage;
  verificationPending = false;

  constructor({ cdpEndpoint = process.env.AMAZON_CHROME_MODE === 'headless' ? null : 'remote-debugging://chrome' } = {}) {
    this.cdpEndpoint = cdpEndpoint;
  }

  enqueue(operation) {
    const result = this.pending.then(operation);
    this.pending = result.catch(() => {});
    return result;
  }

  async connect() {
    if (this.browser?.isConnected()) return;
    this.attachedPage = null;
    this.verificationPending = false;
    try {
      if (this.cdpEndpoint) {
        this.browser = await chromium.connectOverCDP(this.cdpEndpoint, {
          noDefaults: true,
          timeout: 45_000,
        });
        [this.context] = this.browser.contexts();
        if (!this.context) throw new Error('No Chrome profile available.');
      } else {
        this.browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: 15_000 });
        this.context = await this.browser.newContext();
      }
    } catch {
      await this.browser?.close().catch(() => {});
      throw new AmazonError(
        'browser_unavailable',
        this.cdpEndpoint
          ? 'Could not attach to Chrome. Open Chrome, enable remote debugging at chrome://inspect/#remote-debugging and approve the connection.'
          : 'Could not start Google Chrome.',
      );
    }
  }

  async withPage(url, kind, extract) {
    return this.enqueue(async () => {
      await this.connect();
      let page = this.attachedPage;
      if (!page || page.isClosed() || (page.url() !== 'about:blank' && !ownedOrigins.includes(new URL(page.url()).origin))) {
        page = await this.context.newPage();
        if (this.cdpEndpoint) {
          this.attachedPage = page;
          this.verificationPending = false;
        }
      }
      const stateArgs = { kind, searchCard: SEARCH_CARD };
      try {
        if (this.verificationPending && await page.evaluate(pageState, stateArgs) === 'challenge') {
          throw new AmazonError('challenge_required', 'Amazon still requires browser verification.');
        }
        this.verificationPending = false;
        const response = await navigate(page, url, kind);
        const status = response?.status();
        if (status === 403 || status === 429) {
          throw new AmazonError('access_restricted', 'Amazon restricted access to the page.');
        }
        if (status === 404 && kind === 'product') {
          throw new AmazonError('product_not_found', 'Amazon did not find this ASIN.');
        }
        if (status === 503) {
          throw new AmazonError('service_unavailable', 'Amazon reported that the service was temporarily unavailable.');
        }
        if (status >= 400) {
          throw new AmazonError('http_error', 'Amazon returned HTTP ' + status + '.');
        }

        let state;
        try {
          const handle = await page.waitForFunction(pageState, stateArgs, { timeout: 7_000 });
          state = await handle.jsonValue();
        } catch (error) {
          if (error instanceof errors.TimeoutError) {
            throw new AmazonError('page_unrecognized', 'Amazon returned a page without the expected content.');
          }
          throw error;
        }
        if (state === 'challenge') {
          throw new AmazonError('challenge_required', 'Amazon requested browser verification.');
        }
        if (state === 'unavailable') {
          throw new AmazonError('service_unavailable', 'Amazon reported that the service was temporarily unavailable.');
        }
        if (state === 'missing') {
          throw new AmazonError('product_not_found', 'Amazon did not find this ASIN.');
        }
        if (state === 'sign_in') {
          throw new AmazonError('sign_in_required', 'Sign into Amazon in Chrome, then retry the basket tool.');
        }
        const finalUrl = new URL(page.url());
        const expectedPath = kind === 'basket' ? finalUrl.pathname === BASKET_PATH || finalUrl.pathname === '/cart'
          : kind === 'search' ? /^\/s\/?$/.test(finalUrl.pathname) : productAsinFromPath(finalUrl.pathname);
        if (finalUrl.origin !== new URL(url).origin || !expectedPath) {
          throw new AmazonError('unexpected_redirect', 'Amazon redirected away from the requested page type.');
        }
        return await extract(page, finalUrl, state);
      } catch (error) {
        if (this.cdpEndpoint && error instanceof AmazonError && error.code === 'challenge_required') {
          this.verificationPending = true;
          await page.bringToFront().catch(() => {});
          throw new AmazonError('challenge_required', 'Complete verification in the Amazon tab in Chrome, then retry this tool.');
        }
        throw error;
      } finally {
        if (!this.cdpEndpoint) await page.close().catch(() => {});
      }
    });
  }

  search(query, { offset = 0, limit, marketplace = defaultMarketplace } = {}) {
    const url = new URL('/s', marketplace.origin);
    url.searchParams.set('k', query);
    return this.withPage(url.href, 'search', async (page, _finalUrl, state) => {
      const products = [];
      const seen = new Set();
      if (state === 'ready') {
        const cards = await page.evaluate(readSearchCards, { selector: SEARCH_CARD, ratingCountSuffix });
        for (const card of cards) {
          if (!ASIN.test(card.asin) || !card.name || seen.has(card.asin)) continue;
          seen.add(card.asin);
          const prices = card.prices.map(display => parsePrice(display, marketplace));
          products.push({
            asin: card.asin,
            brand: card.brand ?? null,
            name: card.name,
            tagline: card.tagline ?? null,
            url: productUrl(card.asin, marketplace),
            price: prices.length === 1 ? prices[0] : null,
            priceOptions: prices.length > 1 ? prices : [],
            voucherPrice: card.voucherPrice ? parsePrice(card.voucherPrice, marketplace) : null,
            sponsored: card.sponsored,
            rating: parseRating(card.rating),
            ratingCount: parseRatingCount(card.ratingCount, marketplace),
            delivery: card.delivery ?? null,
          });

        }
        if (!products.length) {
          throw new AmazonError('page_unrecognized', 'Amazon returned result cards without usable product identifiers.');
        }
      }
      const end = limit === undefined ? products.length : offset + limit;
      return {
        query,
        marketplace: marketplace.domain,
        offset,
        total: products.length,
        nextOffset: end < products.length ? end : null,
        products: products.slice(offset, end),
      };
    });
  }

  basket(marketplace = defaultMarketplace) {
    const url = marketplace.origin + BASKET_PATH;
    return this.withPage(url, 'basket', async (page, _finalUrl, state) => {
      const basket = await page.evaluate(readBasket);
      const items = basket.items.filter(item => ASIN.test(item.asin)).map(item => ({
        ...item,
        url: productUrl(item.asin, marketplace),
        price: item.price ? parsePrice(item.price, marketplace) : null,
      }));
      if (state === 'ready' && !items.length) {
        throw new AmazonError('page_unrecognized', 'Amazon did not expose readable items in the active basket.');
      }
      return {
        marketplace: marketplace.domain,
        url,
        items,
        subtotal: basket.subtotal ? parsePrice(basket.subtotal, marketplace) : null,
      };
    });
  }

  details(requestedAsin, marketplace = defaultMarketplace) {
    return this.withPage(productUrl(requestedAsin, marketplace), 'product', async (page, finalUrl) => {
      let product = await page.evaluate(readProduct);
      if (!product.images?.length && typeof page.locator === 'function') {
        const loaded = await page.locator(
          '#landingImage[src*="/images/I/"], #landingImage[data-a-dynamic-image], #main-image-container img[src*="/images/I/"], #altImages img[src*="/images/I/"], #ebooksImgBlkFront[src*="/images/I/"]',
        ).first().waitFor({ state: 'attached', timeout: 2_000 }).then(() => true, () => false);
        if (loaded) product = await page.evaluate(readProduct);
      }
      const pathAsin = productAsinFromPath(finalUrl.pathname);
      const asin = ASIN.test(product.pageAsin) ? product.pageAsin : pathAsin;
      if (!asin || !product.title) {
        throw new AmazonError('page_unrecognized', 'Amazon did not expose the product title and ASIN.');
      }
      const priceHistory = await lookupPriceHistory(page, asin, marketplace);
      return {
        requestedAsin,
        asin,
        title: product.title,
        url: productUrl(asin, marketplace),
        marketplace: marketplace.domain,
        price: product.price ? parsePrice(product.price, marketplace) : null,
        availability: product.availability,
        soldBy: product.soldBy ?? null,
        dispatchedBy: product.dispatchedBy ?? null,
        condition: product.condition ?? null,
        delivery: (product.delivery ?? []).map(display => ({
          display, charge: parseDeliveryCharge(display, marketplace),
        })),
        voucher: product.voucher ?? null,
        voucherPrice: product.voucherPrice ? parsePrice(product.voucherPrice, marketplace) : null,
        manufacturerContent: product.manufacturerContent ?? [],
        videos: product.videos ?? [],
        rating: parseRating(product.rating),
        ratingCount: parseRatingCount(product.ratingCount, marketplace),
        selectedVariant: product.selectedVariant,
        aboutThisItem: product.aboutThisItem ?? [],
        productDescription: product.productDescription ?? null,
        productInformation: product.productInformation ?? [],
        images: product.images ?? [],
        ...(priceHistory ? { priceHistory } : {}),
      };
    });
  }

  async close() {
    await this.browser?.close();
  }
}
