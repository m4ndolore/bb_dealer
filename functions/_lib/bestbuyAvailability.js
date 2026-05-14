// Workers-friendly port of services/bestbuyAvailability.js.
// Uses puppeteer (Browser Rendering) instead of Playwright; the underlying
// JSON API call to /productfulfillment/c/api/2.0/storeAvailability is the
// same.
import { launchBrowser, newPreparedPage, DEFAULT_UA } from './browser.js';

const STORE_AVAIL_URL = 'https://www.bestbuy.com/productfulfillment/c/api/2.0/storeAvailability';

export const conditionCodeMap = { fair: '0', good: '1', excellent: '2' };

export function mapConditionCodeToLabel(code) {
  return ({ '0': 'fair', '1': 'good', '2': 'excellent' })[String(code)] || String(code);
}

function basePayload(zipCode) {
  return {
    locationId: null,
    zipCode,
    showOnShelf: true,
    lookupInStoreQuantity: false,
    xboxAllAccess: false,
    consolidated: false,
    showOnlyOnShelf: false,
    showInStore: false,
    pickupTypes: ['UPS_ACCESS_POINT', 'FEDEX_HAL'],
    onlyBestBuyLocations: true,
    items: [],
  };
}

function buildItemsFromCombos({ combos, quantity = 1 }) {
  return combos.map((combo, idx) => ({
    sku: String(combo.sku),
    condition: String(combo.condition),
    quantity,
    itemSeqNumber: String(idx + 1),
    reservationToken: null,
    selectedServices: [],
    requiredAccessories: [],
    isTradeIn: false,
    isLeased: false,
  }));
}

export function extractHits(respJson) {
  const hits = [];
  for (const item of respJson?.items || []) {
    const sku = String(item?.sku);
    const conditionCode = String(item?.condition);
    for (const loc of item?.locations || []) {
      const av = loc?.availability;
      const qty = Number(av?.availablePickupQuantity || 0);
      if (qty <= 0) continue;
      hits.push({
        sku,
        conditionCode,
        storeId: String(loc?.locationId),
        qty,
        fulfillmentType: av?.fulfillmentType,
        minDate: av?.minDate,
        maxDate: av?.maxDate,
        minPickupMinutes: av?.minPickupMinutes,
        maxPickupTime: av?.maxPickupTime,
        displayDateType: av?.displayDateType,
        availabilityToken: av?.availabilityToken,
      });
    }
  }
  return hits;
}

// Warm a single page once per request, then reuse for all zip lookups.
export async function withBestBuyPage(env, fn) {
  const browser = await launchBrowser(env);
  try {
    const page = await newPreparedPage(browser, { userAgent: DEFAULT_UA });
    await page.goto('https://www.bestbuy.com', {
      waitUntil: 'domcontentloaded',
      timeout: 25000,
    }).catch(() => {});
    return await fn(page);
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function getStoreAvailability(page, { zipCode, skus, conditions }) {
  if (!zipCode) throw new Error('zipCode required');

  const combos = [];
  for (const sku of skus) {
    for (const cond of conditions) {
      const condCode = conditionCodeMap[cond] || String(cond);
      combos.push({ sku: String(sku), condition: String(condCode) });
    }
  }
  if (combos.length === 0) return { hits: [] };

  const payload = basePayload(zipCode);
  payload.items = buildItemsFromCombos({ combos });

  const json = await page.evaluate(
    async ({ url, body }) => {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r.ok) return { __error: `storeAvailability failed ${r.status}` };
      return r.json();
    },
    { url: STORE_AVAIL_URL, body: payload },
  );

  if (json?.__error) throw new Error(json.__error);
  return { hits: extractHits(json) };
}
