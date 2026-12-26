import { setTimeout as delay } from 'node:timers/promises';
import { chromium, errors } from 'playwright';
import { ASIN, parseDeliveryCharge, parsePrice, parseRating, parseRatingCount, productUrl, ratingCountSuffix } from './normalize.js';
import { defaultMarketplace, ownedOrigins, productAsinFromPath, productFromUrl } from './marketplaces.js';
import { BASKET_PATH, readBasket } from './basket.js';
import { declineProtection } from './basket-protection.js';
import { ORDERS_PATH, ORDER_DETAILS_PATH, isOrderPath, orderSearchForm, readOrdersPage } from './orders.js';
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
        const { finalUrl, state } = await this.openPage(page, url, kind);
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

  async openPage(page, url, kind) {
    const stateArgs = { kind, searchCard: SEARCH_CARD };
    const response = await navigate(page, url, kind);
    const status = response?.status();
    if (status === 403 || status === 429) {
      throw new AmazonError('access_restricted', 'Amazon restricted access to the page.');
    }
    if (status === 404 && kind === 'order-detail') {
      throw new AmazonError('order_not_found', 'Amazon did not find this order on the requested marketplace.');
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
      throw new AmazonError('sign_in_required', 'Sign into Amazon in Chrome, then retry this tool.');
    }
    const finalUrl = new URL(page.url());
    const expectedPath = kind === 'basket' ? finalUrl.pathname === BASKET_PATH || finalUrl.pathname === '/cart'
      : kind === 'orders' || kind === 'order-detail' ? isOrderPath(finalUrl.pathname, kind)
        : kind === 'search' ? /^\/s\/?$/.test(finalUrl.pathname) : productAsinFromPath(finalUrl.pathname);
    if (finalUrl.origin !== new URL(url).origin || !expectedPath) {
      throw new AmazonError('unexpected_redirect', 'Amazon redirected away from the requested page type.');
    }
    return { finalUrl, state };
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

  orders({ year, query, offset = 0 } = {}, marketplace = defaultMarketplace) {
    const url = new URL(ORDERS_PATH, marketplace.origin);
    if (!query) {
      if (year !== undefined) url.searchParams.set('timeFilter', 'year-' + year);
      if (offset) url.searchParams.set('startIndex', String(offset));
    }
    return this.withPage(url.href, 'orders', async (page, _finalUrl, state) => {
      if (query) {
        const form = await page.evaluate(orderSearchForm);
        const action = form?.action ? new URL(form.action) : null;
        if (!action || action.origin !== marketplace.origin || !isOrderPath(action.pathname, 'orders')
            || form.method !== 'get' || !['search', 'searchTerm'].includes(form.name)) {
          throw new AmazonError('order_search_unavailable', 'Amazon did not show a recognised order search form.');
        }
        action.searchParams.set(form.name, query);
        if (offset) action.searchParams.set('startIndex', String(offset));
        ({ state } = await this.openPage(page, action.href, 'orders'));
      }
      const data = await page.evaluate(readOrdersPage, { detail: false });
      if (state === 'ready' && !data.orders.length) {
        throw new AmazonError('orders_unreadable', 'Amazon showed order cards without readable order numbers.');
      }
      const next = data.nextUrl ? new URL(data.nextUrl) : null;
      const nextIndex = Number(next?.searchParams.get('startIndex'));
      const nextOffset = next?.origin === marketplace.origin && isOrderPath(next.pathname, 'orders')
        && Number.isSafeInteger(nextIndex) && nextIndex > offset ? nextIndex : null;
      return {
        marketplace: marketplace.domain,
        offset,
        nextOffset,
        orders: data.orders.map(order => this.orderSummary(order, marketplace)),
      };
    });
  }

  orderDetails(orderId, marketplace = defaultMarketplace) {
    const url = new URL(ORDER_DETAILS_PATH, marketplace.origin);
    url.searchParams.set('orderID', orderId);
    return this.withPage(url.href, 'order-detail', async (page, finalUrl) => {
      const data = await page.evaluate(readOrdersPage, { detail: true });
      const order = data.orders.find(item => item.orderId === orderId);
      if (finalUrl.searchParams.get('orderID') !== orderId || !order || !order.items.length) {
        throw new AmazonError('order_unreadable', 'Amazon did not expose items for that exact order in this layout.');
      }
      return { marketplace: marketplace.domain, ...this.orderSummary(order, marketplace) };
    });
  }

  orderSummary(order, marketplace) {
    return {
      orderId: order.orderId,
      date: order.date,
      total: order.total ? parsePrice(order.total, marketplace) : null,
      items: order.items.map(({ href, ...item }) => {
        const product = href && productFromUrl(href);
        const asin = product?.marketplace === marketplace ? product.asin : null;
        return { ...item, asin, url: asin ? productUrl(asin, marketplace) : null };
      }),
    };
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

  setBasketQuantity({ asin, lineId, quantity }, marketplace = defaultMarketplace) {
    const basketUrl = marketplace.origin + BASKET_PATH;
    return this.withPage(basketUrl, 'basket', async (page, _url, state) => {
      const basket = await page.evaluate(readBasket);
      if (state === 'ready' && !basket.items.length) {
        throw new AmazonError('basket_unreadable', 'Amazon did not expose readable active basket items.');
      }
      const matching = basket.items.filter(item => lineId ? item.lineId === lineId : item.asin === asin);
      if (matching.length > 1) {
        throw new AmazonError('basket_item_ambiguous', 'More than one basket line matches. View the basket and use its lineId.');
      }
      const [item] = matching;
      if (!item && quantity !== 0) throw new AmazonError('basket_item_not_found', 'The item is absent. Use Add to Basket to add it.');
      const result = (previousQuantity, changed) => ({
        marketplace: marketplace.domain, basketUrl, lineId: item?.lineId ?? lineId ?? null,
        asin: item?.asin ?? asin ?? null, previousQuantity, quantity, changed,
      });
      if (!item || item.quantity === quantity) return result(item?.quantity ?? 0, false);
      if (item.quantity === null) throw new AmazonError('basket_unreadable', 'The current quantity is unavailable.');

      const rows = '#sc-active-cart .sc-list-item[data-asin]:not([data-removed="true"], [data-itemtype="saved"])';
      const key = item.lineId ? JSON.stringify(item.lineId) : null;
      const selector = key
        ? rows + ':is([data-itemid=' + key + '], [data-item-id=' + key + ']):visible'
        : rows + '[data-asin=' + JSON.stringify(item.asin) + ']:visible';
      const row = page.locator(selector);
      const unavailable = (message) => new AmazonError('quantity_unavailable', message);
      const unverified = () => new AmazonError('basket_update_unverified', 'Amazon did not confirm the requested quantity. View the basket before retrying.');
      const oneControl = async selector => {
        if (await row.count() !== 1) throw unverified();
        const handles = await row.locator(selector).elementHandles();
        if (handles.length !== 1) throw unavailable('Amazon did not show one unambiguous control for this basket line.');
        return handles[0];
      };
      const observed = async expected => {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const opened = await this.openPage(page, basketUrl, 'basket');
            const latest = await page.evaluate(readBasket);
            if (opened.state === 'ready' && !latest.items.length) throw unverified();
            const lines = latest.items.filter(line => item.lineId ? line.lineId === item.lineId : line.asin === item.asin);
            if (lines.length > 1) throw unverified();
            if ((lines[0]?.quantity ?? (lines.length ? null : 0)) === expected) return;
          } catch (error) {
            if (!(error instanceof AmazonError) || !['page_unrecognized', 'network_error', 'timeout'].includes(error.code)) {
              throw unverified();
            }
          }
          if (attempt < 2) await delay(1_000);
        }
        throw unverified();
      };
      const waitForRowUpdate = expected => page.waitForFunction(({ selector, expected }) => {
        const visibleSelector = selector.replace(/:visible$/, '');
        const row = document.querySelector(visibleSelector);
        if (!row) return expected === 0;
        const current = row.dataset.quantity
          || row.querySelector('[data-a-selector="value"], .a-dropdown-prompt')?.textContent.trim();
        return Number(current) === expected;
      }, { selector, expected }, { timeout: 6_000 }).catch(() => {});
      const clickAndConfirm = async (control, expected) => {
        try {
          await control.click({ timeout: 4_000 });
        } catch {
          throw unverified();
        } finally {
          await control.dispose().catch(() => {});
        }
        await waitForRowUpdate(expected);
        await observed(expected);
      };

      if (quantity === 0) {
        const remove = await oneControl(
          'input[name^="submit.delete"]:visible:enabled, button[name^="submit.delete"]:visible:enabled, a[data-action="delete"]:visible, [data-action="delete"] a:visible',
        );
        await clickAndConfirm(remove, 0);
        return result(item.quantity, true);
      }

      const dropdown = row.locator('select[name*="quantity" i]:visible:enabled');
      if (await row.count() !== 1) throw unverified();
      if (await dropdown.count() === 1) {
        const control = await oneControl('select[name*="quantity" i]:visible:enabled');
        try {
          const options = await control.evaluate(select => Array.from(select.options).filter(option => !option.disabled).map(option => option.value));
          if (!options.includes(String(quantity))) {
            throw unavailable('Amazon does not offer that quantity in this basket line.');
          }
          await control.selectOption(String(quantity), { timeout: 4_000 }).catch(() => { throw unverified(); });
        } finally {
          await control.dispose().catch(() => {});
        }
        await waitForRowUpdate(quantity);
        await observed(quantity);
        return result(item.quantity, true);
      }

      const step = quantity > item.quantity ? 1 : -1;
      const remaining = Math.abs(quantity - item.quantity);
      if (remaining > 10) throw unavailable('Amazon only showed step controls for this line. Set this large quantity directly in the basket.');
      const action = step > 0 ? 'increment' : 'decrement';
      const label = step > 0 ? 'Increase quantity' : 'Decrease quantity';
      const buttons = [
        'button[data-a-selector=' + action + ']:visible:enabled',
        'button[data-action=' + action + ']:visible:enabled',
        'button[aria-label^="' + label + '" i]:visible:enabled',
      ].join(', ');
      for (let offset = 1; offset <= remaining; offset++) {
        const button = await oneControl(buttons).catch(error => {
          if (offset > 1) throw unverified();
          throw error;
        });
        await clickAndConfirm(button, item.quantity + step * offset);
      }
      return result(item.quantity, true);
    });
  }

  addToBasket(asin, marketplace = defaultMarketplace, { quantity = 1, expectedPrice, expectedSoldBy } = {}) {
    const basketUrl = marketplace.origin + BASKET_PATH;
    const listingUrl = productUrl(asin, marketplace);
    const count = async (page, state) => {
      if (state === 'empty') return 0;
      const basket = await page.evaluate(readBasket);
      if (!basket.items.length || basket.items.some(item => item.asin === asin && item.quantity === null)) {
        throw new AmazonError('basket_unreadable', 'Amazon did not show enough basket data to verify the quantity.');
      }
      return basket.items.filter(item => item.asin === asin).reduce((total, item) => total + item.quantity, 0);
    };

    return this.withPage(basketUrl, 'basket', async (page, _url, state) => {
      const before = await count(page, state);
      const listing = await this.openPage(page, listingUrl, 'product');
      const product = await page.evaluate(readProduct);
      if (productAsinFromPath(listing.finalUrl.pathname) !== asin || (product.pageAsin && product.pageAsin !== asin)) {
        throw new AmazonError('variant_changed', 'Amazon selected another variant. Check the listing before adding it.');
      }
      const price = product.price ? parsePrice(product.price, marketplace) : null;
      if (price?.amount == null || !price.currency) {
        throw new AmazonError('offer_unavailable', 'Amazon did not show a verifiable price for the selected offer.');
      }
      if (expectedPrice && (price.amount !== expectedPrice.amount || price.currency !== expectedPrice.currency)) {
        throw new AmazonError('offer_changed', 'The selected offer price is now ' + price.display + '. Review it before adding.');
      }
      if (expectedSoldBy && product.soldBy?.trim().toLowerCase() !== expectedSoldBy.trim().toLowerCase()) {
        throw new AmazonError('offer_changed', 'The selected seller differs from the one you expected.');
      }

      const buttons = await page.locator('#add-to-cart-button:visible').elementHandles();
      if (buttons.length !== 1) {
        throw new AmazonError('offer_unavailable', 'Amazon did not show one unambiguous Add to Basket button.');
      }
      const [button] = buttons;
      const inspect = () => button.evaluate(element => {
        const form = element.form;
        const quantityControl = form?.elements.namedItem('quantity');
        return form && {
          action: element.hasAttribute('formaction') ? element.formAction : form.action,
          submitName: element.getAttribute('name'),
          method: element.hasAttribute('formmethod') ? element.formMethod : form.method,
          asin: form.elements.namedItem('ASIN')?.value ?? form.elements.namedItem('ASIN.0')?.value,
          quantity: quantityControl?.value ?? '1',
          subscribe: Boolean(element.closest('[id^="snsAccordionRow"], [id*="subscribeAndSave" i]')),
        };
      });
      const form = await inspect();
      if (!form || form.asin !== asin || form.method.toLowerCase() !== 'post' || form.submitName !== 'submit.add-to-cart' || form.subscribe) {
        throw new AmazonError('offer_unavailable', 'The Add to Basket form did not match this one-time offer.');
      }
      const action = new URL(form.action);
      const basketAction = /^\/(?:cart\/add-to-cart|gp\/product\/handle-buy-box)(?:\/|$)/;
      if (action.origin !== marketplace.origin || !basketAction.test(action.pathname)) {
        throw new AmazonError('offer_unavailable', 'Amazon used an unrecognised basket form.');
      }
      if (Number(form.quantity) !== quantity) {
        const handle = await button.evaluateHandle(element => {
          const control = element.form?.elements.namedItem('quantity');
          return control?.tagName === 'SELECT' ? control : null;
        });
        try {
          const select = handle.asElement();
          if (!select) throw new Error('No quantity dropdown.');
          await select.selectOption(String(quantity), { timeout: 3_000 });
        } catch {
          throw new AmazonError('quantity_unavailable', 'Amazon does not offer that quantity on this listing.');
        } finally {
          await handle.dispose();
        }
      }
      const confirmed = await inspect();
      if (confirmed?.asin !== asin || confirmed.action !== form.action || confirmed.method !== form.method
          || confirmed.submitName !== form.submitName || confirmed.subscribe || Number(confirmed.quantity) !== quantity) {
        throw new AmazonError('offer_changed', 'Amazon changed the selected product, quantity or offer before it could be added.');
      }

      if (Number(form.quantity) !== quantity) {
        const offer = await page.evaluate(readProduct);
        const newPrice = offer.price ? parsePrice(offer.price, marketplace) : null;
        if (newPrice?.amount !== price.amount || newPrice.currency !== price.currency
            || (expectedSoldBy && offer.soldBy?.trim().toLowerCase() !== expectedSoldBy.trim().toLowerCase())) {
          throw new AmazonError('offer_changed', 'Amazon changed the price or selected seller when the quantity changed.');
        }
      }

      // Arm the response watcher first and click only once. A timeout can still mean Amazon received the click.
      const submitted = page.waitForResponse(response => {
        const url = new URL(response.url());
        return response.request().method() === 'POST' && url.origin === action.origin && basketAction.test(url.pathname);
      }, { timeout: 10_000 }).catch(() => null);
      await button.click({ timeout: 5_000 }).catch(() => {});
      await submitted;

      if (await declineProtection(page, marketplace.origin) === 'unresolved') {
        throw new AmazonError('protection_prompt_unresolved', 'Amazon showed a protection plan without a clear No option. Review the open tab and basket before retrying.');
      }

      let after;
      const expectedQuantity = before + quantity;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const basket = await this.openPage(page, basketUrl, 'basket');
          after = await count(page, basket.state);
          if (after >= expectedQuantity) break;
        } catch (error) {
          const transient = error instanceof AmazonError &&
            ['page_unrecognized', 'service_unavailable', 'basket_unreadable', 'timeout', 'network_error'].includes(error.code);
          if (!transient || attempt === 2) {
            throw new AmazonError('basket_update_unverified', 'The add was attempted, but the basket could not be verified. View the basket before retrying.');
          }
        }
        if (attempt < 2) await delay(1_000);
      }
      if (after !== expectedQuantity) {
        throw new AmazonError('basket_update_unverified', 'The basket did not show the expected quantity change. View it before retrying.');
      }
      return { asin, title: product.title, marketplace: marketplace.domain, addedQuantity: quantity, basketQuantity: after, unitPrice: price, basketUrl };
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
