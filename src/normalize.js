export const ASIN = /^[A-Z0-9]{10}$/;
export const ORIGIN = 'https://www.amazon.co.uk';

export function productUrl(asin) {
  return ORIGIN + '/dp/' + asin;
}

export function parsePrice(display) {
  const match = /^£\s*(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})$/.exec(display);
  const amount = match ? Number(match[1].replaceAll(',', '') + '.' + match[2]) : null;
  return {
    display,
    amount: Number.isFinite(amount) ? amount : null,
    currency: display.includes('£') ? 'GBP' : null,
  };
}

export function parseRating(text) {
  const match = /^(\d(?:\.\d+)?)\s+out of 5\b/i.exec(text ?? '');
  const rating = match ? Number(match[1]) : null;
  return rating !== null && rating <= 5 ? rating : null;
}

export function parseRatingCount(text) {
  const match = /^\(?(\d{1,3}(?:,\d{3})+|\d+)\)?(?:\s+(?:global\s+)?ratings?)?$/i.exec(text ?? '');
  const count = match ? Number(match[1].replaceAll(',', '')) : null;
  return Number.isSafeInteger(count) ? count : null;
}
