export const SEARCH_CARD = '[data-component-type="s-search-result"][data-asin]:not([data-asin=""])';

export function pageState({ kind, searchCard }) {
  if (document.querySelector('#captchacharacters, form[action*="validateCaptcha"]')
      || /robot check|captcha/i.test(document.title)) {
    return 'challenge';
  }
  if (/\b503\b.*(?:service unavailable|error)|^service unavailable|^toutes nos excuses$|^servicio no disponible$/i.test(document.title)) {
    return 'unavailable';
  }
  if (kind === 'orders' || kind === 'order-detail') {
    if (location.pathname === '/ap/signin' || document.querySelector('#ap_email, #ap_email_login, #ap_password')) return 'sign_in';
    if (kind === 'order-detail' && document.querySelector('#orderDetails, #order-details, #orderDetailsPage, [data-component="orderDetails"]')) return 'ready';
    if (kind === 'orders' && document.querySelector('.order-card, [data-component="orderCard"]')) return 'ready';
    const list = document.querySelector('#ordersContainer, #order-history-container, #yourOrders, main, [role="main"]');
    if (kind === 'orders' && list && /\b(?:no orders found|you have not placed any orders|we couldn.t find any orders|you haven.t placed any orders|aucune commande trouvée|keine bestellungen gefunden)\b/i.test(list.innerText)) return 'empty';
  }
  if (kind === 'basket') {
    if (document.querySelector('#sc-active-cart .sc-list-item[data-asin]:not([data-asin=""], [data-removed="true"])')) return 'ready';
    if (document.querySelector('#sc-empty-cart')?.checkVisibility({ visibilityProperty: true })) return 'empty';
    const cart = document.querySelector('#sc-page-content');
    if (cart?.querySelector('#sc-active-cart')
        && /^\s*your (?:amazon )?(?:shopping )?(?:basket|cart) is empty[.!]?\s*$/im.test(cart.innerText)) return 'empty';
    if (location.pathname === '/ap/signin' || document.querySelector('#ap_email, #ap_email_login, #ap_password')) return 'sign_in';
  }
  if (kind === 'product' && document.querySelector('#productTitle')?.textContent.trim()) {
    return 'ready';
  }
  if (kind === 'search' && document.querySelector(searchCard + ' h2')) {
    return 'ready';
  }
  const mainText = (document.querySelector('main, #search, #pageContent') ?? document.body)?.innerText ?? '';
  if (kind === 'search' && /\bno results for\b|\bdid not match any products\b|keine ergebnisse für|aucun résultat pour|nessun risultato per|no hay resultados para|検索結果がありません/i.test(mainText)) {
    return 'empty';
  }
  if (kind === 'product' && /page not found|seite nicht gefunden|page introuvable|pagina non trovata|página no encontrada|ページが見つかりません/i.test(document.title)) {
    return 'missing';
  }
  return null;
}

export function readSearchCards(input) {
  const { selector, ratingCountSuffix } = typeof input === 'string'
    ? { selector: input, ratingCountSuffix: '(?:global ratings?|ratings?)' } : input;
  const countLabel = new RegExp('^\\s*[\\d.,\\s]+\\s*' + ratingCountSuffix + '\\s*$', 'i');
  const adLabel = /^(?:sponsored|gesponsert|sponsorisé|sponsorizzato|patrocinado|スポンサー)(?:\s+(?:ad|anzeige))?$/i;
  const voucherLabel = /\b(?:voucher price|coupon price|coupon-preis|gutscheinpreis|prix avec coupon|prezzo con coupon|precio con cupón)\b|クーポン適用後/i;
  const text = value => (value ?? '').replace(/\s+/g, ' ').trim();

  return Array.from(document.querySelectorAll(selector), card => {
    const titleArea = card.querySelector('[data-cy="title-recipe"]') ?? card;
    const headings = [...titleArea.querySelectorAll('h2')];
    const heading = headings.find(node => node.closest('a[href]') || node.querySelector('a[href]'))
      ?? headings.find(node => node.hasAttribute('aria-label'))
      ?? (headings.length === 1 ? headings[0] : null);
    const titleLink = heading?.closest('a[href]') ?? heading?.querySelector('a[href]');
    const brand = heading && headings[0] !== heading && !headings[0].closest('a')
      && headings[0].parentElement.matches('.a-color-secondary') ? text(headings[0].innerText) : '';
    const productTitle = text(heading?.getAttribute('aria-label') || heading?.innerText)
      .replace(/^(?:Sponsored Ad|Gesponserte Anzeige|Annonce sponsorisée|Annuncio sponsorizzato|Anuncio patrocinado|スポンサー広告)\s*[-–—:]\s*/i, '');

    const taglineRow = titleArea !== card && heading
      ? [...titleArea.querySelectorAll(':scope > .a-row.a-color-secondary')].find(row =>
          !row.querySelector('h2, a') && (heading.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING),
        )
      : null;

    const voucherPrices = new Set();
    const prices = Array.from(card.querySelectorAll('.a-price:not(.a-text-price)'), price => {
      if (!price.checkVisibility({ visibilityProperty: true }) || price.closest('.a-price-per-unit')) {
        return null;
      }
      const display = price.querySelector('.a-offscreen')?.textContent.trim();
      const voucher = price.closest('.s-coupon-checkbox-label');
      if (voucher && voucherLabel.test(voucher.innerText)) {
        if (display) voucherPrices.add(display);
        return null;
      }
      if (price.closest('.s-coupon-tile-price-content')) return null;
      return display;
    }).filter(Boolean);

    const asin = card.getAttribute('data-asin');
    const hasAdMarker = Boolean(
      card.closest('.AdHolder, [data-component-type="sp-sponsored-result"]')
      || card.querySelector(
        '[aria-label="Sponsored" i], .s-sponsored-label-text, a[href*="/sspa/click"], a[href*="/gp/slredirect/"]',
      ),
    ) || Array.from(card.querySelectorAll('span')).some(node =>
      node.childElementCount === 0 && adLabel.test(node.innerText.trim()),
    );
    const directLink = titleLink?.origin === location.origin
      && /^\/(?:[^/]+\/)*(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/|$)/.exec(titleLink.pathname)?.[1] === asin;
    const sponsored = hasAdMarker ? true : directLink && card.closest('.s-main-slot') ? false : null;

    const reviews = card.querySelector('[data-cy="reviews-block"]') ?? card;
    const stars = reviews.querySelector('[data-cy="reviews-ratings-slot"] .a-icon-alt, .a-icon-star-small .a-icon-alt, .a-icon-star .a-icon-alt, a[aria-label*="out of 5 stars" i]');
    const count = [...reviews.querySelectorAll('[aria-label]')]
      .map(node => node.getAttribute('aria-label'))
      .find(label => countLabel.test(label))
      ?? reviews.querySelector('a[href*="#customerReviews" i] .s-underline-text')?.innerText;
    const delivery = card.querySelector('[data-cy="delivery-block"], [data-cy="delivery-recipe"]');
    return {
      asin,
      brand: brand || null,
      name: productTitle,
      tagline: text(taglineRow?.innerText) || null,
      prices: [...new Set(prices)],
      sponsored,
      voucherPrice: voucherPrices.size === 1 ? [...voucherPrices][0] : null,
      rating: text(stars?.getAttribute('aria-label') || stars?.textContent),
      ratingCount: text(count),
      delivery: delivery?.innerText.split('\n').map(text).filter(Boolean).join('\n') || null,
    };
  });
}

export function readProduct() {
  const getText = (root, selector) => root.querySelector(selector)?.innerText.trim().replace(/\s+/g, ' ') || null;
  const priceAreas = [
    '#desktop_qualifiedBuyBox #corePriceDisplay_desktop_feature_div',
    '#qualifiedBuybox #corePrice_feature_div',
    '#buybox #corePrice_feature_div',
    '#apex_offerDisplay_desktop #corePrice_feature_div',
    '#corePriceDisplay_desktop_feature_div',
    '#corePrice_feature_div',
  ];
  let price = null;
  let priceArea = null;
  for (const selector of priceAreas) {
    const area = document.querySelector(selector);
    if (!area?.checkVisibility({ visibilityProperty: true })) continue;

    const prices = new Set(Array.from(area.querySelectorAll('.a-price:not(.a-text-price)'), element => {
      if (!element.checkVisibility({ visibilityProperty: true }) || element.closest('.a-price-per-unit')) return null;
      if (element.closest('#usedAccordionRow, #olpLinkWidget_feature_div, #aod-ingress-link')) return null;
      const accessiblePrice = element.querySelector('.a-offscreen')?.textContent.trim();
      if (accessiblePrice) return accessiblePrice;

      const symbol = element.querySelector('.a-price-symbol')?.textContent.trim();
      const whole = element.querySelector('.a-price-whole')?.textContent.trim().replace(/[.,]$/, '');
      const fraction = element.querySelector('.a-price-fraction')?.textContent.trim();
      if (symbol && /^[\d.,\s]+$/.test(whole ?? '')) {
        const decimal = element.querySelector('.a-price-decimal')?.textContent.trim()
          || (/^(?:de|fr|it|es)\b/i.test(document.documentElement.lang) ? ',' : '.');
        if (/^\d{2}$/.test(fraction ?? '')) return symbol + whole + decimal + fraction;
        if (/^[¥￥]$/.test(symbol) && !fraction) return symbol + whole;
      }
      return null;
    }).filter(Boolean));
    if (!prices.size) continue;
    if (prices.size === 1) {
      [price] = prices;
      priceArea = area;
    }
    break;
  }

  const selectedVariant = {};
  const variations = document.querySelectorAll('#twister [id^="variation_"], #twister-plus-inline-twister [id^="variation_"], [id^="inline-twister-expanded-dimension-text-"]');
  for (const variation of variations) {
    const prefix = 'inline-twister-expanded-dimension-text-';
    const inline = variation.id.startsWith(prefix);
    const name = variation.id.slice(inline ? prefix.length : 'variation_'.length);
    const value = inline ? variation.innerText.trim() : getText(variation, '.selection');
    if (/^[a-z0-9_]+$/i.test(name) && value) selectedVariant[name] = value;
  }

  const text = value => (value ?? '').replace(/\s+/g, ' ').trim();
  const visible = node => node.checkVisibility({ visibilityProperty: true });
  const firstVisible = (root, selector) => [...root.querySelectorAll(selector)].find(visible);
  const offerRoot = priceArea?.closest('#desktop_qualifiedBuyBox, #qualifiedBuybox, .a-accordion-active')
    ?? firstVisible(document, '#buyBoxAccordion .a-accordion-active')
    ?? firstVisible(document, '#desktop_qualifiedBuyBox, #qualifiedBuybox, #buybox');
  const lines = node => (node?.innerText ?? '').split('\n').map(text).filter(Boolean);
  const fieldValue = (node, label) => lines(node).join(' ').replace(label, '').trim() || null;
  const merchant = offerRoot?.querySelector('#merchantInfoFeature_feature_div');
  const fulfiller = offerRoot?.querySelector('#fulfillerInfoFeature_feature_div');
  const sameMerchant = /^shipper\s*\/\s*seller\b/i.test(lines(merchant).join(' '));
  const soldBy = fieldValue(merchant, /^(?:sold by|shipper\s*\/\s*seller|verkauf durch|vendu par|venduto da|vendido por|販売元)\s*:?\s*/i)
    ?? (offerRoot && getText(offerRoot, '#sellerProfileTrigger')) ?? null;
  const dispatchedBy = sameMerchant ? soldBy : fieldValue(fulfiller, /^(?:dispatches from|ships from|versand durch|expédié par|spedito da|enviado por|出荷元)\s*:?\s*/i);
  const offerRow = offerRoot?.closest('[data-a-accordion-row-name]');
  const condition = (offerRoot && getText(offerRoot, '#condition, [data-feature-name="condition"]'))
    ?? (offerRow && lines(offerRow).find(line => /^(?:buy new|used\s*[-–—:]|renewed\b)/i.test(line)))
    ?? (offerRow?.getAttribute('data-a-accordion-row-name') === 'newAccordionRow' ? 'New' : null);
  const delivery = offerRoot ? [...new Set([...offerRoot.querySelectorAll(
    '[id^="mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE"], [id^="mir-layout-DELIVERY_BLOCK-slot-SECONDARY_DELIVERY_MESSAGE"]',
  )].filter(visible).map(node => text(node.innerText).replace(/\s+Details$/i, '')).filter(Boolean))] : [];
  const voucherNode = offerRoot && firstVisible(offerRoot, '#couponFeature, #couponFeature_feature_div, #promoPriceBlockMessage_feature_div');
  const voucher = lines(voucherNode).filter(line => /\b(?:voucher|coupon|gutschein|cupón)\b|クーポン/i.test(line)).join(' ') || null;
  const voucherPrice = /\b(?:voucher price|coupon price|coupon-preis|gutscheinpreis|prix avec coupon|prezzo con coupon|precio con cupón)\s*:?\s*(.+)$/i.exec(voucher ?? '')?.[1] ?? null;
  const availabilityNode = firstVisible(offerRoot ?? document, '#availability');
  const availability = availabilityNode
    ? text(availabilityNode.querySelector('span')?.innerText || availabilityNode.innerText) || null : null;

  const aboutThisItem = Array.from(document.querySelectorAll('#feature-bullets li'), item =>
    text(item.querySelector('.a-list-item')?.textContent ?? item.textContent),
  ).filter(Boolean);

  const description = document.querySelector('#productDescription, #bookDescription_feature_div .a-expander-content');
  const productDescription = description?.innerText.trim() || null;

  const productInformation = [];
  const grouped = new Map();
  const addEntries = (heading, entries) => {
    if (!entries.length) return;
    if (!grouped.has(heading)) {
      const section = { heading, entries: [] };
      grouped.set(heading, section);
      productInformation.push(section);
    }
    const section = grouped.get(heading);
    for (const entry of entries) {
      if (!section.entries.some(item => item.label === entry.label && item.value === entry.value)) {
        section.entries.push(entry);
      }
    }
  };

  for (const table of document.querySelectorAll('#productDetails_feature_div table, #prodDetails table')) {
    const accordion = table.closest('.a-expander-container');
    const heading = text(accordion?.querySelector('.a-expander-prompt')?.textContent
      || table.caption?.textContent
      || table.previousElementSibling?.matches('h2, h3, h4') && table.previousElementSibling.textContent
      || table.parentElement.previousElementSibling?.matches('h2, h3, h4') && table.parentElement.previousElementSibling.textContent)
      || 'Product Information';
    const entries = Array.from(table.rows).flatMap(row => {
      const [key, data] = row.cells;
      if (!data || row.cells.length !== 2 || data.tagName !== 'TD') return [];
      const label = text(key.textContent);
      const value = text(data.textContent);
      return label && value ? [{ label, value }] : [];
    });
    addEntries(heading, entries);
  }

  const details = document.querySelector('#detailBullets_feature_div');
  if (details) {
    const entries = Array.from(details.querySelectorAll('li')).flatMap(item => {
      const parts = [...(item.querySelector('.a-list-item')?.children ?? [])];
      if (parts.length < 2) return [];
      const label = text(parts[0].textContent).replace(/[\u200e\u200f:]+$/u, '').trim();
      const value = text(parts.slice(1).map(part => part.textContent).join(' '));
      return label && value ? [{ label, value }] : [];
    });
    addEntries('Product details', entries);
  }

  const galleryPhotos = new Map();
  const gallery = [
    ...document.querySelectorAll('img#landingImage, #imgTagWrapperId img, img#main-image, img#imgBlkFront, img#ebooksImgBlkFront'),
    ...document.querySelectorAll('#main-image-container li.image img, #imageBlock li.image img'),
    ...document.querySelectorAll('#altImages li.item img'),
  ];
  const addPhoto = (raw, rank, thumbnail = false) => {
    if (!raw) return;
    try {
      const url = new URL(raw, location.href);
      if (url.protocol !== 'https:' || !/(^|\.)(?:media-amazon\.com|ssl-images-amazon\.com)$/i.test(url.hostname)
          || !/^\/images\/I\/[^/]+\.(?:jpe?g|png|webp)$/i.test(url.pathname)) return;
      url.search = '';
      url.hash = '';
      const key = url.pathname.replace(/\._[^/]*_\.(?=[^.]+$)/, '.');
      if (thumbnail && /_(?:US|SX|SY)\d{1,3}(?:_|[.,])/i.test(url.pathname)) url.pathname = key;
      if (!galleryPhotos.has(key) || galleryPhotos.get(key).rank < rank) {
        galleryPhotos.set(key, { url: url.href, rank });
      }
    } catch {
      // Ignore missing or invalid image references.
    }
  };
  for (const image of gallery) {
    if (image.closest('.videoThumbnail, [class*="variant-VIDEO" i], [data-action*="video" i]')) continue;
    const thumbnail = Boolean(image.closest('#altImages'));
    addPhoto(image.getAttribute('data-old-hires'), 1_000_000_000);
    try {
      const variants = JSON.parse(image.getAttribute('data-a-dynamic-image') ?? '{}');
      for (const [url, size] of Object.entries(variants ?? {})) {
        const area = Array.isArray(size) ? Number(size[0]) * Number(size[1]) : 0;
        if (Number.isFinite(area) && area > 0) addPhoto(url, area);
      }
    } catch {
      // A malformed dynamic-image attribute should not hide the other photo sources.
    }
    addPhoto(image.getAttribute('data-src') || image.currentSrc || image.src, thumbnail ? 1 : 10_000, thumbnail);
  }

  const mediaUrl = raw => {
    if (!raw) return null;
    try {
      const url = new URL(raw, location.href);
      return url.protocol === 'https:' && (url.origin === location.origin || /(^|\.)(?:media-amazon\.com|ssl-images-amazon\.com)$/i.test(url.hostname))
        ? url.href : null;
    } catch {
      return null;
    }
  };
  const imageUrl = image => mediaUrl(image.getAttribute('data-old-hires') || image.getAttribute('data-src') || image.currentSrc || image.src);
  const manufacturerContent = [];
  for (const heading of document.querySelectorAll('#aplus_feature_div h2, #aplus_feature_div h3')) {
    if (!/^from the manufacturer$/i.test(text(heading.textContent))) continue;
    const parts = [];
    for (let node = heading.nextElementSibling; node && !node.matches('h2, h3'); node = node.nextElementSibling) {
      parts.push(node);
    }
    const body = parts.map(part => part.innerText?.trim()).filter(Boolean).join('\n').slice(0, 4000);
    const references = [...new Set(parts.flatMap(part => [...part.querySelectorAll('img')].map(imageUrl)).filter(Boolean))];
    if (body || references.length) manufacturerContent.push({ heading: text(heading.textContent), text: body || null, images: references });
  }

  const videoSection = document.querySelector('#ive-videos-for-this-product-widget_feature_div');
  const videos = [];
  const addVideo = (title, thumbnail, url) => {
    if (!title && !thumbnail && !url) return;
    if (!videos.some(item => item.title === title && item.thumbnail === thumbnail && item.url === url)) {
      videos.push({ title, thumbnail, url });
    }
  };
  if (videoSection) {
    const heroTitle = videoSection.querySelector('[class*="vseProfileDescriptor_"]')?.getAttribute('aria-label');
    for (const video of videoSection.querySelectorAll('video')) {
      const labelledBy = video.getAttribute('aria-labelledby');
      addVideo(
        text(video.getAttribute('aria-label') || (labelledBy && document.getElementById(labelledBy)?.textContent) || video.title || heroTitle) || null,
        mediaUrl(video.getAttribute('poster')),
        mediaUrl(video.getAttribute('src') || video.querySelector('source')?.getAttribute('src')),
      );
    }
    for (const entry of videoSection.querySelectorAll('a[href*="/vdp/"], a[href*="/live/video/"]')) {
      addVideo(
        text(entry.getAttribute('aria-label') || entry.innerText || entry.querySelector('img')?.alt) || null,
        entry.querySelector('img') ? imageUrl(entry.querySelector('img')) : null,
        mediaUrl(entry.getAttribute('href')),
      );
    }
  }

  return {
    aboutThisItem: [...new Set(aboutThisItem)],
    productDescription,
    productInformation,
    images: [...galleryPhotos.values()].map(photo => photo.url),
    pageAsin: document.querySelector('input#ASIN')?.value ?? null,
    title: getText(document, '#productTitle'),
    price,
    availability,
    soldBy,
    dispatchedBy,
    condition,
    delivery,
    voucher,
    voucherPrice,
    manufacturerContent,
    videos,
    rating: document.querySelector('#acrPopover .a-icon-alt')?.textContent.trim() ?? null,
    ratingCount: getText(document, '#acrCustomerReviewText'),
    selectedVariant,
  };
}
