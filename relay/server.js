#!/usr/bin/env node
/**
 * Open-box relay server — runs on the homelab (residential IP).
 *
 * Best Buy's consumer site (www.bestbuy.com) blocks Cloudflare IPs, so the CF
 * Worker cannot fetch the open-box storeAvailability API directly. This relay
 * runs on a residential IP that Best Buy does NOT block, and the Worker reaches
 * it over a Cloudflare Tunnel.
 *
 * Endpoint:
 *   POST /openbox-stores   { sku, zipCode, condition }
 *     headers: x-relay-secret: <RELAY_SECRET>
 *   → { sku, zipCode, condition, conditionName, productPath, localStoreCount, stores: [...] }
 *
 * Env:
 *   RELAY_SECRET   shared secret required on every request (required)
 *   PORT           listen port (default 8787)
 *   HEADLESS       'false' to watch the browser (default headless)
 *
 * The Playwright logic mirrors ../fetch-stores.js, but keeps a single browser
 * warm across requests for speed.
 */

const http = require('http');
const { firefox } = require('playwright');

const RELAY_SECRET = process.env.RELAY_SECRET;
const PORT = parseInt(process.env.PORT || '8787', 10);
const HEADLESS = process.env.HEADLESS !== 'false';

if (!RELAY_SECRET) {
  console.error('FATAL: RELAY_SECRET env var is required');
  process.exit(1);
}

const CONDITION_MAP = {
  '0': 'fair',
  '1': 'satisfactory',
  '2': 'good',
  '3': 'excellent',
};

const NATIONWIDE_ZIPS = [
  '10001', '90001', '60601', '77001', '98101',
  '33101', '80201', '30301', '96813',
];

// ---------------------------------------------------------------------------
// Browser lifecycle — one warm browser reused across requests
// ---------------------------------------------------------------------------

let browserPromise = null;

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = firefox.launch({ headless: HEADLESS });
  }
  let browser = await browserPromise;
  if (!browser.isConnected()) {
    browserPromise = firefox.launch({ headless: HEADLESS });
    browser = await browserPromise;
  }
  return browser;
}

async function newContext(browser) {
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:121.0) Gecko/20100101 Firefox/121.0',
    viewport: { width: 1280, height: 900 },
    locale: 'en-US',
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  return context;
}

// ---------------------------------------------------------------------------
// storeAvailability fetch (from inside the page → first-party + cookies)
// ---------------------------------------------------------------------------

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
      try {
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
        return await response.json();
      } catch (e) {
        return { error: e.message };
      }
    },
    { sku, zipCode, condition }
  );
}

function extractAvailableStores(result) {
  if (!result.ispu?.items?.[0]?.locations || !result.ispu?.locations) return [];

  const storeDetailsMap = {};
  for (const store of result.ispu.locations) storeDetailsMap[store.id] = store;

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
// Core lookup (mirrors fetch-stores.js flow)
// ---------------------------------------------------------------------------

async function lookupOpenBoxStores({ sku, zipCode, condition }) {
  const conditionName = CONDITION_MAP[condition] || 'fair';
  const browser = await getBrowser();
  const context = await newContext(browser);
  const page = await context.newPage();

  try {
    // Step 1: resolve product path via BB click redirect (residential IP → works)
    let resolvedPath;
    await page.goto(`https://api.bestbuy.com/click/-/${sku}/pdp`, {
      waitUntil: 'commit',
      timeout: 45000,
    });
    const match = page.url().match(/\/product\/([^?]+)/);
    if (!match) throw new Error('Could not resolve product path from redirect');
    resolvedPath = match[1];

    // Step 2: load open-box page to establish a cookied session
    const openBoxUrl = `https://www.bestbuy.com/product/${resolvedPath}/sku/${sku}/openbox?condition=${conditionName}`;
    await page.goto(openBoxUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(3000);

    // Step 3: user's zip first
    const allStores = [];
    const seenStoreIds = new Set();

    const localResult = await fetchStoresForZip(page, sku, zipCode, condition);
    if (localResult.error) throw new Error(`storeAvailability: ${localResult.error}`);
    for (const store of extractAvailableStores(localResult)) {
      seenStoreIds.add(store.id);
      allStores.push(store);
    }
    const localStoreCount = allStores.length;

    // Step 4: nationwide sweep
    for (const nwZip of NATIONWIDE_ZIPS) {
      if (nwZip === zipCode) continue;
      try {
        const result = await fetchStoresForZip(page, sku, nwZip, condition);
        if (!result.error) {
          for (const store of extractAvailableStores(result)) {
            if (!seenStoreIds.has(store.id)) {
              seenStoreIds.add(store.id);
              store.distance = null;
              store.searchedFrom = nwZip;
              allStores.push(store);
            }
          }
        }
      } catch {
        // skip this zip
      }
      await page.waitForTimeout(500);
    }

    return {
      sku,
      zipCode,
      condition,
      conditionName,
      productPath: resolvedPath,
      localStoreCount,
      stores: allStores,
    };
  } finally {
    await context.close();
  }
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) reject(new Error('payload too large'));
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const json = (status, obj) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };

  if (req.method === 'GET' && req.url === '/health') {
    return json(200, { ok: true });
  }

  if (req.method !== 'POST' || !req.url.startsWith('/openbox-stores')) {
    return json(404, { error: 'not found' });
  }

  if (req.headers['x-relay-secret'] !== RELAY_SECRET) {
    return json(401, { error: 'unauthorized' });
  }

  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    return json(400, { error: 'invalid JSON body' });
  }

  const sku = String(payload.sku || '').trim();
  const zipCode = String(payload.zipCode || '').trim();
  const condition = String(payload.condition ?? '0').trim();

  if (!sku || !zipCode) {
    return json(400, { error: 'sku and zipCode required' });
  }

  try {
    const result = await lookupOpenBoxStores({ sku, zipCode, condition });
    return json(200, result);
  } catch (e) {
    console.error(`lookup failed (sku=${sku} zip=${zipCode}): ${e.message}`);
    return json(502, {
      sku,
      zipCode,
      condition,
      conditionName: CONDITION_MAP[condition] || 'fair',
      stores: [],
      error: e.message,
    });
  }
});

server.listen(PORT, () => {
  console.log(`open-box relay listening on :${PORT} (headless=${HEADLESS})`);
});
