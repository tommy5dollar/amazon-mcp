const definitions = {
  GB: ['amazon.co.uk', 'en-GB', 'GBP', ['£'], 'uk.camelcamelcamel.com'],
  US: ['amazon.com', 'en-US', 'USD', ['US$', '$'], 'camelcamelcamel.com'],
  CA: ['amazon.ca', 'en-CA', 'CAD', ['CA$', 'C$', '$'], 'ca.camelcamelcamel.com'],
  AU: ['amazon.com.au', 'en-AU', 'AUD', ['AU$', 'A$', '$']],
  DE: ['amazon.de', 'de-DE', 'EUR', ['€']],
  FR: ['amazon.fr', 'fr-FR', 'EUR', ['€']],
  IT: ['amazon.it', 'it-IT', 'EUR', ['€']],
  ES: ['amazon.es', 'es-ES', 'EUR', ['€']],
  JP: ['amazon.co.jp', 'ja-JP', 'JPY', ['¥', '￥', '円']],
};

export const marketplaceCodes = Object.keys(definitions);
export const marketplaces = Object.fromEntries(Object.entries(definitions).map(
  ([code, [domain, locale, currency, symbols, historyDomain]]) => [code, {
    code, domain, locale, currency, symbols,
    origin: 'https://www.' + domain,
    historyOrigin: historyDomain ? 'https://' + historyDomain : null,
  }],
));
export const defaultMarketplace = marketplaces.GB;
export const ownedOrigins = Object.values(marketplaces).flatMap(
  ({ origin, historyOrigin }) => historyOrigin ? [origin, historyOrigin] : [origin],
);

export function configuredMarketplace(code = process.env.AMAZON_MARKETPLACE?.trim().toUpperCase() || 'GB') {
  if (!marketplaceCodes.includes(code)) {
    throw new Error('AMAZON_MARKETPLACE must be one of: ' + marketplaceCodes.join(', '));
  }
  return marketplaces[code];
}

export function productFromUrl(input) {
  try {
    const url = new URL(input);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const marketplace = Object.values(marketplaces).find(
      item => url.hostname === item.domain || url.hostname === 'www.' + item.domain,
    );
    const asin = productAsinFromPath(url.pathname);
    return marketplace && asin ? { asin, marketplace } : null;
  } catch {
    return null;
  }
}

export function productAsinFromPath(path) {
  return /\/(?:dp|gp\/product|gp\/aw\/d)\/([a-z0-9]{10})(?:\/|$)/i.exec(path)?.[1].toUpperCase() ?? null;
}
