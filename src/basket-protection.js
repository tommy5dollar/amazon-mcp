function findProtection({ origin, reportPending = false }) {
  if (location.origin !== origin) return null;
  const visible = element => element.checkVisibility({ visibilityProperty: true });
  const controls = 'button, input[type="button"], input[type="submit"], a, [role="button"]';
  const available = element => visible(element) && !element.matches(':disabled, [aria-disabled="true"]');
  const noCoverage = [...document.querySelectorAll(controls)].filter(element => available(element)
    && element.closest('#attachSiNoCoverage, #attachSiNoCoverage-announce'));
  if (noCoverage.length === 1) return noCoverage[0];
  if (noCoverage.length > 1) return reportPending ? 'pending' : null;

  const dialogs = [...document.querySelectorAll('[role="dialog"], dialog[open], .a-popover')].filter(element =>
    visible(element) && /\b(?:add (?:extra )?protection|protection plan|protect your (?:purchase|product|item)|accidental damage cover|product insurance)\b/i.test(
      (element.getAttribute('aria-label') ?? '') + ' ' + element.innerText,
    ),
  );
  const declines = new Set(dialogs.flatMap(dialog => [...dialog.querySelectorAll(controls)].filter(element => {
    const label = (element.getAttribute('aria-label') || (element.tagName === 'INPUT' ? element.value : element.innerText) || '').replace(/\s+/g, ' ');
    return available(element) && /^(?:no(?:,?\s+thanks?)?|no\s+protection|decline\s+protection|continue\s+without\s+protection)[.!]?$/i.test(label.trim());
  })));
  if (declines.size === 1) return [...declines][0];
  return reportPending && dialogs.length ? 'pending' : null;
}

export async function declineProtection(page, origin) {
  const args = { origin };
  const match = await page.waitForFunction(findProtection, args, { timeout: 2_000 }).catch(() => null);
  if (!match) {
    return await page.evaluate(findProtection, { ...args, reportPending: true }).catch(() => null) ? 'unresolved' : 'absent';
  }
  try {
    const button = match.asElement();
    if (!button) return 'unresolved';
    await button.click({ timeout: 4_000 });
    return 'declined';
  } catch {
    return 'unresolved';
  } finally {
    await match.dispose().catch(() => {});
  }
}
