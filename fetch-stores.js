#!/usr/bin/env node
/**
 * Playwright script to fetch Best Buy open-box store availability
 *
 * Usage: node fetch-stores.js <sku> <zipCode> <condition> [productPath]
 *
 * If productPath is provided, goes directly to open-box page (faster).
 * If not provided, first resolves the product URL via API redirect.
 *
 * Condition codes: 0=fair, 1=satisfactory, 2=good, 3=excellent
 *
 * If no stores found in user's zipCode, searches nationwide using strategic zipcodes.
 *
 * Outputs JSON to stdout: { sku, zipCode, condition, conditionName, productPath, stores: [...] }
 */

// Best Buy's edge (Akamai) resets whichever browser fingerprint it currently
// dislikes — some days Firefox (NS_ERROR_NET_INTERRUPT), some days Chromium
// (ERR_HTTP2_PROTOCOL_ERROR). Try each engine in turn until one gets through.
// Promote a specific engine with ENGINE=firefox|chromium|webkit.
const { chromium, firefox, webkit } = require('playwright');

const ENGINES = {
  firefox: {
    launcher: firefox,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:121.0) Gecko/20100101 Firefox/121.0'
  },
  chromium: {
    launcher: chromium,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
  },
  webkit: {
    launcher: webkit,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15'
  }
};

function engineOrder() {
  const all = ['firefox', 'chromium', 'webkit'];
  const first = all.includes(process.env.ENGINE) ? process.env.ENGINE : 'firefox';
  return [first, ...all.filter((e) => e !== first)];
}

// Connection resets / stalls from the bot wall — worth retrying on the other
// engine. Anything else (bad SKU, parse errors) is not.
function isEdgeBlock(err) {
  return /ERR_HTTP2_PROTOCOL_ERROR|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_EMPTY_RESPONSE|NS_ERROR_NET_INTERRUPT|NS_ERROR_NET_RESET|Timeout \d+ms exceeded|API returned (403|5\d\d)|timed out|aborted/i.test(err.message);
}

const sku = process.argv[2];
const zipCode = process.argv[3];
const condition = process.argv[4] || '0';
const productPath = process.argv[5] || null;

const conditionMap = {
  '0': 'fair',
  '1': 'satisfactory',
  '2': 'good',
  '3': 'excellent'
};

// Strategic US zipcodes for nationwide search (~250mi radius each). Kept in
// sync with relay/server.js — gaps here mean missed stock (a Topeka unit was
// once invisible because no zip covered Kansas).
const NATIONWIDE_ZIPCODES = [
  '10001',  // NYC
  '30301',  // Atlanta
  '33101',  // Miami
  '60601',  // Chicago
  '75201',  // Dallas
  '77001',  // Houston
  '64106',  // Kansas City
  '55401',  // Minneapolis
  '80201',  // Denver
  '85001',  // Phoenix
  '90001',  // Los Angeles
  '94102',  // San Francisco
  '98101',  // Seattle
  '96813',  // Honolulu
];

async function fetchStoresForZip(page, sku, zip, condition) {
  const result = await page.evaluate(async ({ sku, zipCode, condition }) => {
    const payload = {
      locationId: '',
      zipCode: zipCode,
      showOnShelf: true,
      lookupInStoreQuantity: true,
      consolidated: false,
      items: [{ sku: sku, condition: condition, quantity: 1 }],
      onlyBestBuyLocations: true,
      pickupTypes: ['UPS_ACCESS_POINT', 'FEDEX_HAL'],
      // showInStore + lookupInStoreQuantity must be true or the API omits
      // pickup availability for store-only (CHECK_STORES) open-box units.
      showInStore: true,
      showOnlyOnShelf: false,
      xboxAllAccess: false
    };

    try {
      // Akamai tarpits suspected bots (accepts the request, never responds);
      // without a timeout this fetch — and the whole process — hangs forever.
      const response = await fetch('/productfulfillment/c/api/2.0/storeAvailability', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30000)
      });

      if (!response.ok) {
        return { error: `API returned ${response.status}` };
      }

      return await response.json();
    } catch (e) {
      return { error: e.message };
    }
  }, { sku, zipCode: zip, condition });

  return result;
}

function extractAvailableStores(result) {
  if (!result.ispu?.items?.[0]?.locations || !result.ispu?.locations) {
    return [];
  }

  // Build a map of store details from ispu.locations
  const storeDetailsMap = {};
  for (const store of result.ispu.locations) {
    storeDetailsMap[store.id] = store;
  }

  // Filter to only stores that have actual availability
  const availableStores = [];
  for (const loc of result.ispu.items[0].locations) {
    if (loc.availability && loc.availability.availablePickupQuantity > 0) {
      const storeDetails = storeDetailsMap[loc.locationId];
      if (storeDetails) {
        availableStores.push({
          id: storeDetails.id,
          name: storeDetails.name,
          address: storeDetails.address,
          city: storeDetails.city,
          state: storeDetails.state,
          zipCode: storeDetails.zipCode,
          phone: storeDetails.phone,
          distance: storeDetails.distance,
          quantity: loc.availability.availablePickupQuantity,
          pickupDate: loc.availability.minDate
        });
      }
    }
  }

  return availableStores;
}

async function runLookup(engineName, isHeadless) {
  const conditionName = conditionMap[condition] || 'fair';
  const { launcher, userAgent } = ENGINES[engineName];

  const browser = await launcher.launch({
    headless: isHeadless
  });

  const context = await browser.newContext({
    userAgent,
    viewport: { width: 1280, height: 900 },
    locale: 'en-US'
  });

  await context.addInitScript(() => {
    // Hide webdriver property
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });

  const page = await context.newPage();

  try {
    let resolvedPath = productPath;

    // Step 1: Resolve product path from the product page itself.
    // (api.bestbuy.com/click redirects get reset by BB's edge; the /site/{sku}.p
    // page loads fine and redirects to the canonical URL.)
    if (!resolvedPath) {
      console.error('Step 1: Resolving product path via /site/{sku}.p ...');
      await page.goto(`https://www.bestbuy.com/site/${sku}.p?skuId=${sku}`, {
        waitUntil: 'domcontentloaded',
        timeout: 60000
      });
      const match = page.url().match(/\/product\/([^?]+?)\/sku\//) || page.url().match(/\/product\/([^?]+)/);
      if (match) {
        resolvedPath = match[1];
        console.error(`  Product path: ${resolvedPath}`);
      } else {
        console.error(`  No /product/ path in ${page.url()} — using this page as session`);
      }
    }

    // Step 2: Load open-box page if we have a path; otherwise the product page
    // we're already on is a sufficient first-party session for the API call.
    if (resolvedPath) {
      const openBoxUrl = `https://www.bestbuy.com/product/${resolvedPath}/sku/${sku}/openbox?condition=${conditionName}`;
      console.error(`Step 2: Loading open-box page for session...`);
      console.error(`  URL: ${openBoxUrl}`);
      await page.goto(openBoxUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    }
    await page.waitForTimeout(3000);

    // Step 3: Call storeAvailability API for user's zipcode first
    console.error(`Step 3: Checking stores near ${zipCode}...`);

    const result = await fetchStoresForZip(page, sku, zipCode, condition);

    if (result.error) {
      // Throw so an edge block (403 / timeout) can trigger the engine fallback.
      throw new Error(`storeAvailability: ${result.error}`);
    }

    let allStores = extractAvailableStores(result);
    const seenStoreIds = new Set(allStores.map(s => s.id));
    const localStoreCount = allStores.length;

    console.error(`  Found ${result.ispu?.locations?.length || 0} nearby stores, ${allStores.length} have this open-box item`);

    // Step 4: Always search nationwide to find ALL available stores
    console.error('Step 4: Searching nationwide for all available stock...');

    for (const nationwideZip of NATIONWIDE_ZIPCODES) {
      // Skip if it's the same as user's zip
      if (nationwideZip === zipCode) continue;

      console.error(`  Checking ${nationwideZip}...`);

      try {
        const nationwideResult = await fetchStoresForZip(page, sku, nationwideZip, condition);

        if (!nationwideResult.error) {
          const stores = extractAvailableStores(nationwideResult);

          // Add only new stores (dedupe by ID)
          for (const store of stores) {
            if (!seenStoreIds.has(store.id)) {
              seenStoreIds.add(store.id);
              // Clear distance since it's relative to a different zip
              store.distance = null;
              store.searchedFrom = nationwideZip;
              allStores.push(store);
            }
          }

          console.error(`    Found ${stores.length} stores with stock`);
        }
      } catch (e) {
        console.error(`    Error: ${e.message}`);
      }

      // Small delay between requests
      await page.waitForTimeout(500);
    }

    console.error(`  Total: ${allStores.length} stores nationwide (${localStoreCount} local, ${allStores.length - localStoreCount} other regions)`);

    return {
      sku,
      zipCode,
      condition,
      conditionName,
      productPath: resolvedPath,
      buttonState: result.buttonState?.[0]?.buttonState,
      localStoreCount,
      stores: allStores
    };
  } finally {
    await browser.close();
  }
}

async function fetchStores() {
  const conditionName = conditionMap[condition] || 'fair';
  const isHeadless = process.env.HEADLESS !== 'false';

  console.error(`SKU: ${sku}, Zip: ${zipCode}, Condition: ${conditionName}`);
  console.error(`Headless: ${isHeadless}`);

  let lastError;
  for (const engineName of engineOrder()) {
    console.error(`Engine: ${engineName}`);
    try {
      const result = await runLookup(engineName, isHeadless);
      console.log(JSON.stringify(result));
      return;
    } catch (e) {
      lastError = e;
      console.error(`Error (${engineName}): ${e.message}`);
      if (!isEdgeBlock(e)) break;
      console.error('  Edge block — retrying with the other engine...');
    }
  }

  console.log(JSON.stringify({
    sku,
    zipCode,
    condition,
    conditionName,
    stores: [],
    error: lastError.message
  }));
}

if (!sku || !zipCode) {
  console.error('Usage: node fetch-stores.js <sku> <zipCode> <condition> [productPath]');
  console.error('  condition: 0=fair, 1=satisfactory, 2=good, 3=excellent');
  console.error('  productPath: optional, e.g., "apple-macbook-air.../JJGCQ8R67J"');
  process.exit(1);
}

fetchStores().catch(e => {
  console.error(`Fatal: ${e.message}`);
  console.log(JSON.stringify({ error: e.message, stores: [] }));
  process.exit(1);
});
