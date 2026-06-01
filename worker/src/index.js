/**
 * Unified API Worker — routes requests to handler functions.
 *
 * Endpoints:
 *   GET  /health                     → health check
 *   GET  /api/products               → fetch all deals (cached)
 *   GET  /api/openbox-stores/:sku    → open-box store availability
 *   GET  /api/stores/:sku            → regular store inventory
 *   GET  /api/store-availability     → legacy compat (same as openbox-stores)
 */

import { handleProducts, handleStores } from './api.js';

// ---------------------------------------------------------------------------
// Store availability constants (open-box pickup via BB internal API)
// ---------------------------------------------------------------------------

const NATIONWIDE_ZIPS = [
  '10001', // NYC
  '90001', // LA
  '60601', // Chicago
  '77001', // Houston
  '98101', // Seattle
  '33101', // Miami
  '80201', // Denver
  '30301', // Atlanta
  '96813', // Honolulu
];

const STORE_AVAIL_URL =
  'https://www.bestbuy.com/productfulfillment/c/api/2.0/storeAvailability';

const CONDITION_MAP = {
  '0': 'fair',
  '1': 'satisfactory',
  '2': 'good',
  '3': 'excellent',
};

// ---------------------------------------------------------------------------
// Open-box store availability helpers
// ---------------------------------------------------------------------------

function buildPayload(sku, zipCode, condition) {
  return {
    locationId: '',
    zipCode,
    showOnShelf: true,
    lookupInStoreQuantity: false,
    consolidated: false,
    items: [{ sku, condition, quantity: 1 }],
    onlyBestBuyLocations: true,
    pickupTypes: ['UPS_ACCESS_POINT', 'FEDEX_HAL'],
    showInStore: false,
    showOnlyOnShelf: false,
    xboxAllAccess: false,
  };
}

async function fetchStoresForZip(sku, zipCode, condition) {
  const payload = buildPayload(sku, zipCode, condition);

  const response = await fetch(STORE_AVAIL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      Origin: 'https://www.bestbuy.com',
      Referer: 'https://www.bestbuy.com/',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    return { error: `API returned ${response.status}`, status: response.status };
  }
  return response.json();
}

function extractAvailableStores(result) {
  if (!result.ispu?.items?.[0]?.locations || !result.ispu?.locations) {
    return [];
  }

  const storeDetailsMap = {};
  for (const store of result.ispu.locations) {
    storeDetailsMap[store.id] = store;
  }

  const stores = [];
  for (const loc of result.ispu.items[0].locations) {
    if (loc.availability && loc.availability.availablePickupQuantity > 0) {
      const details = storeDetailsMap[loc.locationId];
      if (details) {
        stores.push({
          id: details.id,
          name: details.name,
          address: details.address,
          city: details.city,
          state: details.state,
          zipCode: details.zipCode,
          phone: details.phone,
          distance: details.distance,
          quantity: loc.availability.availablePickupQuantity,
          pickupDate: loc.availability.minDate,
        });
      }
    }
  }
  return stores;
}

// ---------------------------------------------------------------------------
// Store availability handler (open-box)
// ---------------------------------------------------------------------------

async function handleStoreAvailability(url, env) {
  // Support both path-based (/api/openbox-stores/:sku) and query-based (/api/store-availability?sku=X)
  let sku, zipCode, condition;

  if (url.pathname.startsWith('/api/openbox-stores/')) {
    sku = url.pathname.split('/api/openbox-stores/')[1];
    zipCode = url.searchParams.get('zipCode');
    condition = url.searchParams.get('condition') || '0';
  } else {
    sku = url.searchParams.get('sku');
    zipCode = url.searchParams.get('zipCode');
    condition = url.searchParams.get('condition') || '0';
  }

  const conditionName = CONDITION_MAP[condition] || 'fair';

  if (!sku || !zipCode) {
    return Response.json(
      { error: 'sku and zipCode required' },
      { status: 400 }
    );
  }

  try {
    let allStores = [];
    const seenStoreIds = new Set();

    // Check user's local zip first
    const localResult = await fetchStoresForZip(sku, zipCode, condition);

    if (!localResult.error) {
      const localStores = extractAvailableStores(localResult);
      for (const store of localStores) {
        seenStoreIds.add(store.id);
        allStores.push(store);
      }
    }

    const localStoreCount = allStores.length;

    // Nationwide sweep
    const nationwidePromises = NATIONWIDE_ZIPS
      .filter((nwZip) => nwZip !== zipCode)
      .map(async (nwZip) => {
        try {
          const result = await fetchStoresForZip(sku, nwZip, condition);
          if (!result.error) {
            return { nwZip, stores: extractAvailableStores(result) };
          }
        } catch {
          // skip
        }
        return { nwZip, stores: [] };
      });

    const nationwideResults = await Promise.all(nationwidePromises);

    for (const { nwZip, stores } of nationwideResults) {
      for (const store of stores) {
        if (!seenStoreIds.has(store.id)) {
          seenStoreIds.add(store.id);
          store.distance = null;
          store.searchedFrom = nwZip;
          allStores.push(store);
        }
      }
    }

    return Response.json({
      sku,
      zipCode,
      condition,
      conditionName,
      localStoreCount,
      stores: allStores,
    });
  } catch (e) {
    return Response.json(
      {
        sku,
        zipCode,
        condition,
        conditionName,
        stores: [],
        error: e.message,
      },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// Worker entry point
// ---------------------------------------------------------------------------

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return Response.json({ ok: true, ts: Date.now() });
    }

    if (url.pathname === '/api/products') {
      return handleProducts(url, env);
    }

    if (url.pathname.startsWith('/api/openbox-stores/')) {
      return handleStoreAvailability(url, env);
    }

    if (url.pathname.startsWith('/api/stores/')) {
      return handleStores(url, env);
    }

    // Backward compat with the old query-param-based path
    if (url.pathname === '/api/store-availability') {
      return handleStoreAvailability(url, env);
    }

    return new Response('Not found', { status: 404 });
  },
};
