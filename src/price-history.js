import { parsePrice } from './normalize.js';

import { defaultMarketplace } from './marketplaces.js';

export function readHistoryTable() {
  for (const table of document.querySelectorAll('table')) {
    const rows = Array.from(table.rows, row => Array.from(row.cells, cell =>
      cell.innerText.replace(/\s+/g, ' ').trim(),
    ));
    const header = rows[0]?.map(cell => cell.toLowerCase());
    if (header?.[0] === 'price type' && header[1] === 'lowest ever' && header[2] === 'highest ever'
        && header[3]?.startsWith('current') && header[4] === 'average') {
      return {
        rows: rows.slice(1),
        updatesStopped: /no longer receives updates/i.test(document.body.innerText),
      };
    }
  }
  return null;
}

function parseObservation(cell, marketplace) {
  const match = /^(.+?)(?:\s*\(([^)]+)\))?$/.exec(cell ?? '');
  if (!match) return null;
  const price = parsePrice(match[1], marketplace);
  if (price.amount === null) return null;
  return { ...price, date: match[2] ?? null };
}

const types = {
  amazon: 'amazon',
  '3rd party new': 'third_party_new',
  '3rd party used': 'third_party_used',
  'third party new': 'third_party_new',
  'third party used': 'third_party_used',
};

export async function lookupPriceHistory(page, asin, marketplace = defaultMarketplace) {
  if (!marketplace.historyOrigin) return null;
  const url = marketplace.historyOrigin + '/product/' + asin;
  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 8_000 });
    const location = new URL(page.url());
    if (!response?.ok() || location.origin !== marketplace.historyOrigin
        || !location.pathname.endsWith('/product/' + asin)) return null;

    const table = await page.evaluate(readHistoryTable);
    if (!table) return null;
    const offers = [];
    for (const [label, lowest, highest, latest, average] of table.rows) {
      const type = types[label?.toLowerCase()];
      if (!['amazon', 'third_party_new', 'third_party_used'].includes(type)) continue;
      const summary = {
        type,
        lowest: parseObservation(lowest, marketplace),
        highest: parseObservation(highest, marketplace),
        latest: parseObservation(latest, marketplace),
        average: parseObservation(average, marketplace),
      };
      if (summary.lowest || summary.highest || summary.latest || summary.average) offers.push(summary);
    }
    return offers.length ? { source: 'camelcamelcamel', url, updatesStopped: table.updatesStopped, offers } : null;
  } catch {
    return null;
  }
}
