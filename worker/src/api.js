/**
 * API handler implementations for the unified Worker
 */

import { fetchDealsResult as fetchBestBuyDeals } from './bestbuy.js';
import { fetchDeals as fetchMicrocenterDeals } from './microcenter.js';
import { fetchDeals as fetchAafesDeals } from './aafes.js';

// Metro zip codes for nationwide store searches
const METRO_ZIPS = ['10001', '90001', '60601', '77001', '98101', '33101', '80201', '30301', '96813'];

// Source adapters: name → fetch function
const SOURCES = {
  bestbuy: (env) => fetchBestBuyDeals(env.BESTBUY_API_KEY, env),
  microcenter: async (env) => ({ deals: await fetchMicrocenterDeals(env) }),
  aafes: async (env) => ({ deals: await fetchAafesDeals(env) }),
};

/**
 * GET /api/products
 * Fetch deals from all sources (Best Buy, Micro Center, AAFES).
 * Each source is fetched independently — one failure doesn't block the others.
 */
export async function handleProducts(url, env) {
  const requestedSources = url.searchParams.get('sources')?.split(',') || Object.keys(SOURCES);

  const results = await Promise.allSettled(
    requestedSources
      .filter(name => SOURCES[name])
      .map(async (name) => {
        const start = Date.now();
        try {
          const sourceResult = await SOURCES[name](env);
          return { name, ...sourceResult, duration: Date.now() - start, success: true };
        } catch (e) {
          return { name, deals: [], duration: Date.now() - start, success: false, error: e.message };
        }
      })
  );

  let allDeals = [];
  const sources = {};
  const errors = [];

  for (const result of results) {
    const r = result.value; // allSettled always resolves
    sources[r.name] = { count: r.deals.length, duration: r.duration, success: r.success };
    if (r.success) {
      allDeals.push(...r.deals);
      if (r.cached !== undefined) sources[r.name].cached = r.cached;
      if (r.stale !== undefined) sources[r.name].stale = r.stale;
      if (r.timestamp !== undefined) sources[r.name].timestamp = r.timestamp;
      if (r.upstreamError) {
        sources[r.name].warning = r.upstreamError;
        errors.push({ source: r.name, error: r.upstreamError, stale: true });
      }
    } else {
      sources[r.name].error = r.error;
      errors.push({ source: r.name, error: r.error });
    }
  }

  // Sort all deals by discount descending
  allDeals.sort((a, b) => (b.discount || 0) - (a.discount || 0));

  return Response.json({
    products: allDeals,
    sources,
    errors,
  });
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
