import { json, jsonError, delay } from '../../_lib/http.js';

const METRO_ZIPS = [
  '10001', '90001', '60601', '77001', '98101', '33101', '80201', '30301', '96813',
];

// GET /api/stores/:sku?postalCode=XXXXX&nationwide=true
// Calls Best Buy's public Products Stores API. Pure fetch, no browser needed.
export async function onRequestGet({ params, request, env }) {
  const sku = params.sku;
  const url = new URL(request.url);
  const postalCode = url.searchParams.get('postalCode');
  const nationwide = url.searchParams.get('nationwide') === 'true';

  if (!sku) return jsonError('SKU required', 400);
  if (!env.BESTBUY_API_KEY) return jsonError('No API key configured', 500);

  let zipCodes;
  if (nationwide) {
    zipCodes = postalCode ? [postalCode, ...METRO_ZIPS] : METRO_ZIPS;
  } else if (postalCode) {
    zipCodes = [postalCode];
  } else {
    return jsonError('Postal code required for local search', 400);
  }

  const allStores = [];
  const seen = new Set();
  let failures = 0;

  for (let i = 0; i < zipCodes.length; i++) {
    const zip = zipCodes[i];
    if (i > 0) await delay(nationwide ? 1500 : 500);
    if (failures >= 3) {
      await delay(5000);
      failures = 0;
    }
    try {
      const r = await fetch(
        `https://api.bestbuy.com/v1/products/${sku}/stores.json?postalCode=${zip}&apiKey=${env.BESTBUY_API_KEY}`,
        { headers: { accept: 'application/json' } },
      );
      if (!r.ok) {
        failures++;
        if (r.status === 403 || r.status === 429) await delay(3000);
        continue;
      }
      const data = await r.json();
      failures = 0;
      for (const store of data.stores || []) {
        if (!seen.has(store.storeID)) {
          seen.add(store.storeID);
          store.searchedFrom = zip;
          allStores.push(store);
        }
      }
    } catch (e) {
      failures++;
    }
  }

  if (postalCode && allStores.length) {
    allStores.sort((a, b) => {
      const aLocal = a.searchedFrom === postalCode;
      const bLocal = b.searchedFrom === postalCode;
      if (aLocal && !bLocal) return -1;
      if (!aLocal && bLocal) return 1;
      return (a.distance || 9999) - (b.distance || 9999);
    });
  }

  return json({ sku, postalCode, nationwide, stores: allStores.slice(0, 25) });
}
