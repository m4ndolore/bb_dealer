import { launch } from '@cloudflare/playwright';

// Strategic US zipcodes for nationwide search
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

async function fetchStoresForZip(page, sku, zipCode, condition) {
  return page.evaluate(
    async ({ sku, zipCode, condition }) => {
      const payload = {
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

      const response = await fetch(
        '/productfulfillment/c/api/2.0/storeAvailability',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(payload),
        }
      );

      if (!response.ok) return { error: `API returned ${response.status}` };
      return response.json();
    },
    { sku, zipCode, condition }
  );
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

const CONDITION_MAP = {
  '0': 'fair',
  '1': 'satisfactory',
  '2': 'good',
  '3': 'excellent',
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return Response.json({ ok: true, ts: Date.now() });
    }

    if (url.pathname !== '/api/store-availability') {
      return new Response('Not found', { status: 404 });
    }

    const sku = url.searchParams.get('sku');
    const zipCode = url.searchParams.get('zipCode');
    const condition = url.searchParams.get('condition') || '0';
    const conditionName = CONDITION_MAP[condition] || 'fair';

    if (!sku || !zipCode) {
      return Response.json(
        { error: 'sku and zipCode query params required' },
        { status: 400 }
      );
    }

    let browser;
    try {
      browser = await launch(env.BROWSER);
      const page = await browser.newPage();

      // Navigate to Best Buy to establish session cookies
      const openBoxUrl = `https://www.bestbuy.com/site/${sku}.p?skuId=${sku}#tab=buyingOptions`;
      await page.goto(openBoxUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });

      // Small wait for cookies/session to settle
      await page.waitForTimeout(2000);

      // Check user's local zip first
      const localResult = await fetchStoresForZip(
        page, sku, zipCode, condition
      );

      let allStores = [];
      const seenStoreIds = new Set();

      if (!localResult.error) {
        const localStores = extractAvailableStores(localResult);
        for (const store of localStores) {
          seenStoreIds.add(store.id);
          allStores.push(store);
        }
      }

      const localStoreCount = allStores.length;

      // Nationwide sweep
      for (const nwZip of NATIONWIDE_ZIPS) {
        if (nwZip === zipCode) continue;

        try {
          const result = await fetchStoresForZip(
            page, sku, nwZip, condition
          );

          if (!result.error) {
            const stores = extractAvailableStores(result);
            for (const store of stores) {
              if (!seenStoreIds.has(store.id)) {
                seenStoreIds.add(store.id);
                store.distance = null;
                store.searchedFrom = nwZip;
                allStores.push(store);
              }
            }
          }
        } catch {
          // continue on individual zip failures
        }

        // Brief delay between requests
        await page.waitForTimeout(300);
      }

      await page.close();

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
    } finally {
      if (browser) {
        try {
          await browser.close();
        } catch {
          // ignore close errors
        }
      }
    }
  },
};
