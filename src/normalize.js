import { defaultMarketplace } from './marketplaces.js';

export const ASIN = /^[A-Z0-9]{10}$/;

export function productUrl(asin, marketplace = defaultMarketplace) {
  return marketplace.origin + '/dp/' + asin;
}

const escape = value => value.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
const space = value => value.replace(/[\u00a0\u202f]/g, ' ').trim();

function separators(locale) {
  const parts = new Intl.NumberFormat(locale).formatToParts(12345.67);
  return {
    group: space(parts.find(part => part.type === 'group')?.value ?? ',') || ' ',
    decimal: parts.find(part => part.type === 'decimal')?.value ?? '.',
  };
}

function wholePattern(group) {
  return '(?:\\d{1,3}(?:' + escape(group) + '\\d{3})+|\\d+)';
}

const isoCurrencies = new Set(Intl.supportedValuesOf('currency'));
const currencySymbols = {
  'US$': 'USD', 'CA$': 'CAD', 'C$': 'CAD', 'AU$': 'AUD', 'A$': 'AUD', 'NZ$': 'NZD',
  '£': 'GBP', '€': 'EUR', '¥': 'JPY', '￥': 'JPY', '円': 'JPY',
};

function displayedCurrency(text, marketplace) {
  const code = [...text.matchAll(/\b[A-Z]{3}\b/g)].map(match => match[0]).find(value => isoCurrencies.has(value));
  if (code) return { code, marker: code };
  for (const [marker, symbolCurrency] of Object.entries(currencySymbols)) {
    if (text.includes(marker)) return { code: symbolCurrency, marker };
  }
  if (text.includes('$') && marketplace.symbols.includes('$')) return { code: marketplace.currency, marker: '$' };
  return null;
}

export function parsePrice(display, marketplace = defaultMarketplace) {
  const text = space(display);
  const currency = displayedCurrency(text, marketplace);
  if (!currency) return { display, amount: null, currency: null };

  const marker = escape(currency.marker);
  const number = text.replace(new RegExp('^' + marker + '\\s*|\\s*' + marker + '$', 'g'), '');
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency: currency.code }).resolvedOptions().maximumFractionDigits;
  const amounts = new Set();
  if (text !== number) {
    for (const locale of new Set([marketplace.locale, 'en-GB', 'de-DE', 'fr-FR'])) {
      const { group, decimal } = separators(locale);
      const fraction = digits ? escape(decimal) + '\\d{' + digits + '}' : '';
      if (new RegExp('^' + wholePattern(group) + fraction + '$').test(number)) {
        const amount = Number(number.replaceAll(group, '').replace(decimal, '.'));
        if (Number.isFinite(amount)) amounts.add(amount);
      }
    }
  }
  return { display, amount: amounts.size === 1 ? [...amounts][0] : null, currency: currency.code };
}

export function parseRating(text) {
  const match = /^(?:(?:星5つ中の?|5つ星のうち)\s*)?([0-5](?:[.,]\d+)?)\s*(?:out of 5\b|von 5\b|sur 5\b|su 5\b|de 5\b|sobre 5\b|(?:つ?星|$))/i.exec(text ?? '');
  const rating = match ? Number(match[1].replace(',', '.')) : null;
  return rating !== null && rating <= 5 ? rating : null;
}

export const ratingCountSuffix = '(?:global\\s+ratings?|ratings?|(?:globale\\s+)?(?:Sterne)?Bewertung(?:en)?|évaluations?|valoracion(?:es)?|valoración|valutazion[ei]|個の評価|件の評価|グローバル評価)';

export function parseRatingCount(raw, marketplace = defaultMarketplace) {
  const { group } = separators(marketplace.locale);
  const pattern = '^\\(?(' + wholePattern(group) + ')\\)?(?:\\s*' + ratingCountSuffix + ')?$';
  const match = new RegExp(pattern, 'i').exec(space(raw ?? ''));
  const count = match ? Number(match[1].replaceAll(group, '')) : null;
  return Number.isSafeInteger(count) ? count : null;
}

export function parseDeliveryCharge(display, marketplace = defaultMarketplace) {
  if (/^(?:free delivery|kostenlose lieferung|livraison gratuite|consegna gratuita|entrega gratuita|envío gratis)\b/i.test(display)
      || display.startsWith('無料配送')) return 0;
  const amountText = /^(.*?)\s+(?:delivery|lieferung|livraison|consegna|entrega|envío)\b/i.exec(display)?.[1];
  return amountText ? parsePrice(amountText, marketplace).amount : null;
}
