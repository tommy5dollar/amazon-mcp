export const ORDERS_PATH = '/your-orders/orders';
export const ORDER_DETAILS_PATH = '/gp/your-account/order-details';
export const ORDER_ID = /^\d{3}-\d{7}-\d{7}$/;

export function isOrderPath(path, kind) {
  return kind === 'order-detail'
    ? [ORDER_DETAILS_PATH, '/your-orders/order-details'].includes(path)
    : [ORDERS_PATH, '/your-orders/search', '/gp/your-account/order-history'].includes(path);
}

export function orderSearchForm() {
  const input = document.querySelector('#searchOrdersInput, form[action*="/your-orders/search"] input[name="search"]');
  return input?.form && input.name ? { action: input.form.action, method: input.form.method, name: input.name } : null;
}

export function readOrdersPage({ detail = false } = {}) {
  const clean = value => (value ?? '').replace(/\s+/g, ' ').trim();
  const text = (scope, selector) => clean(scope.querySelector(selector)?.innerText) || null;
  const cards = detail
    ? [document.querySelector('#orderDetails, #order-details, #orderDetailsPage, [data-component="orderDetails"]') ?? document]
    : [...document.querySelectorAll('.order-card, [data-component="orderCard"]')].filter(
      card => !card.parentElement?.closest('.order-card, [data-component="orderCard"]'),
    );
  const orderIdPattern = /\b\d{3}-\d{7}-\d{7}\b/;

  const orders = cards.flatMap(card => {
    const ids = [...card.querySelectorAll('a[href*="orderID="]')].flatMap(link => {
      const url = new URL(link.href, location.href);
      return url.origin === location.origin && /\/order-details\/?$/i.test(url.pathname) ? [url.searchParams.get('orderID')] : [];
    });
    const idText = text(card, '[data-component="orderId"], .yohtmlc-order-id, .order-header');
    const id = ids.find(value => orderIdPattern.test(value ?? ''))
      ?? idText?.match(orderIdPattern)?.[0]
      ?? (detail ? new URL(location.href).searchParams.get('orderID') : null);
    if (!id || !/^\d{3}-\d{7}-\d{7}$/.test(id)) return [];

    const header = card.querySelector('.order-header, [data-component="orderHeader"]');
    const headerValue = label => {
      const key = header && [...header.querySelectorAll('span, dt')].find(node => label.test(clean(node.innerText)));
      return clean(key?.nextElementSibling?.innerText || key?.parentElement?.nextElementSibling?.innerText) || null;
    };
    const date = text(card, '[data-component="orderDate"], .order-date-invoice-item, .order-date') ??
      headerValue(/^(?:order placed|bestellung aufgegeben|commande effectuée|pedido realizado|ordine effettuato|注文日)$/i);
    const total = text(card, '[data-component="orderTotal"], .order-total, .grand-total') ??
      headerValue(/^(?:total|gesamt|totale|合計)$/i);

    const items = [...card.querySelectorAll('.yohtmlc-product-title, [data-component="productTitle"], .a-fixed-left-grid-col .product-title')]
      .filter(node => !node.parentElement?.closest('.yohtmlc-product-title, [data-component="productTitle"], .product-title'))
      .flatMap(node => {
        const title = clean(node.innerText);
        if (!title) return [];
        const row = node.closest('.a-fixed-left-grid, [data-component="purchasedItem"]');
        const shipment = node.closest('.shipment, [data-component="shipment"]');
        const quantityText = row && text(row, '.item-view-qty, .quantity, [data-component="quantity"]');
        const quantity = /^(?:qty|quantity|menge|quantité|cantidad|quantità|数量)?\s*:?\s*(\d+)$/i.exec(quantityText ?? '')?.[1];
        return [{
          title,
          href: (node.matches('a[href]') ? node : node.querySelector('a[href]'))?.href ?? null,
          quantity: quantity && Number.isSafeInteger(Number(quantity)) && Number(quantity) > 0 ? Number(quantity) : null,
          status: (shipment && text(shipment, '[data-component="shipmentStatus"], .delivery-box__primary-text, .shipment-top-row .a-text-bold')) ?? null,
        }];
      });
    return [{ orderId: id, date, total, items }];
  });
  const next = document.querySelector('.a-pagination .a-last:not(.a-disabled) a[href], a[rel="next"][href]');
  return { orders, nextUrl: next?.href ?? null };
}
