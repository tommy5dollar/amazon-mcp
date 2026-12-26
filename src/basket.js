export const BASKET_PATH = '/gp/cart/view.html';

export function readBasket() {
  const clean = value => (value ?? '').replace(/\s+/g, ' ').trim();
  const text = (root, selector) => clean(root.querySelector(selector)?.innerText);
  const active = document.querySelector('#sc-active-cart');
  const cards = active?.querySelectorAll('.sc-list-item[data-asin]:not([data-asin=""], [data-removed="true"])') ?? [];

  const items = Array.from(cards).flatMap(card => {
    if (card.dataset.itemtype && card.dataset.itemtype !== 'active') return [];
    if (!card.checkVisibility({ visibilityProperty: true })) return [];

    const title = text(card, '.sc-product-title, .sc-product-link');
    if (!title) return [];

    const quantityControl = card.querySelector('select[name*="quantity"], input[name*="quantity"]');
    const quantity = card.dataset.quantity || quantityControl?.value
      || text(card, '.sc-action-quantity .a-dropdown-prompt, [data-a-selector="value"]');
    const numericQuantity = /^\d+$/.test(quantity) ? Number(quantity) : null;
    const selection = card.querySelector('input[type="checkbox"][name*="select" i], input[type="checkbox"][data-action*="select" i]');
    const price = text(card, '.sc-product-price, [data-a-class="price"] .a-offscreen');

    const lineId = card.dataset.itemid || card.dataset.itemId || '';
    return [{
      asin: card.dataset.asin,
      lineId: /^[\w.:-]{1,200}$/.test(lineId) ? lineId : null,
      title,
      quantity: Number.isSafeInteger(numericQuantity) && numericQuantity > 0 ? numericQuantity : null,
      selected: selection?.checked ?? null,
      price: price || null,
    }];
  });

  const subtotals = [...document.querySelectorAll('#sc-subtotal-amount-activecart, #sc-subtotal-amount-buybox')];
  const subtotalNode = subtotals.find(node => node.checkVisibility({ visibilityProperty: true }));
  return {
    items,
    subtotal: clean(subtotalNode?.innerText) || null,
  };
}
