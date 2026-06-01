/**
 * API handler implementations for the unified Worker
 */

import { fetchDeals } from './bestbuy.js';

// Metro zip codes for nationwide store searches
const METRO_ZIPS = ['10001', '90001', '60601', '77001', '98101', '33101', '80201', '30301', '96813'];

/**
 * GET /api/products
 * Fetch all deals from Best Buy (cached via KV).
 */
export async function handleProducts(url, env) {
  const apiKey = env.BESTBUY_API_KEY;
  if (!apiKey) {
    return Response.json({ error: 'No API key configured' });
  }

  try {
    const deals = await fetchDeals(apiKey, env);
    return Response.json({
      products: deals,
      sources: { bestbuy: { count: deals.length, success: true } },
      errors: [],
    });
  } catch (e) {
    return Response.json({
      products: [],
      sources: { bestbuy: { count: 0, error: e.message, success: false } },
      errors: [{ source: 'bestbuy', error: e.message }],
    });
  }
}

/**
 * GET /api/stores/:sku?postalCode=X&nationwide=true
 * Regular (non-open-box) store inventory via Best Buy Products API.
 */
export async function handleStores(url, env) {
  const pathParts = url.pathname.split('/api/stores/');
  const sku = pathParts[1];
  const postalCode = url.searchParams.get('postalCode');
  const nationwide = url.searchParams.get('nationwide') === 'true';
  const apiKey = env.BESTBUY_API_KEY;

  if (!sku) {
    return Response.json({ error: 'SKU required' }, { status: 400 });
  }

  if (!apiKey) {
    return Response.json({ error: 'No API key configured' }, { status: 500 });
  }

  if (!nationwide && !postalCode) {
    return Response.json({ error: 'Postal code required for local search' }, { status: 400 });
  }

  try {
    let zipCodes;
    if (nationwide) {
      zipCodes = postalCode ? [postalCode, ...METRO_ZIPS] : METRO_ZIPS;
    } else {
      zipCodes = [postalCode];
    }

    console.log(`Checking store availability for SKU ${sku} (${nationwide ? 'nationwide - ' + zipCodes.length + ' zips' : 'local'})...`);

    const allStores = [];
    const seenStoreIds = new Set();

    // Fetch all zips in parallel for speed
    const results = await Promise.all(
      zipCodes.map(async (zip) => {
        try {
          const storesUrl = `https://api.bestbuy.com/v1/products/${sku}/stores.json?postalCode=${zip}&apiKey=${apiKey}`;
          const res = await fetch(storesUrl);
          if (!res.ok) return { zip, stores: [] };
          const data = await res.json();
          return { zip, stores: data.stores || [] };
        } catch (e) {
          console.log(`  Zip ${zip} failed: ${e.message}`);
          return { zip, stores: [] };
        }
      })
    );

    for (const { zip, stores } of results) {
      for (const store of stores) {
        if (!seenStoreIds.has(store.storeID)) {
          seenStoreIds.add(store.storeID);
          store.searchedFrom = zip;
          allStores.push(store);
        }
      }
    }

    // Sort: user's local results first, then by distance
    if (postalCode && allStores.length > 0) {
      allStores.sort((a, b) => {
        const aLocal = a.searchedFrom === postalCode;
        const bLocal = b.searchedFrom === postalCode;
        if (aLocal && !bLocal) return -1;
        if (!aLocal && bLocal) return 1;
        return (a.distance || 9999) - (b.distance || 9999);
      });
    }

    console.log(`Found ${allStores.length} stores with SKU ${sku}`);

    return Response.json({
      sku,
      postalCode,
      nationwide,
      stores: allStores.slice(0, 25),
    });
  } catch (e) {
    console.log(`Store lookup failed: ${e.message}`);
    return Response.json({ error: e.message, stores: [] }, { status: 500 });
  }
}
