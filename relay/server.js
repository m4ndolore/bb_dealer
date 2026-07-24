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
// Best Buy's edge (Akamai) resets whichever browser fingerprint it currently
// dislikes — some days Firefox (NS_ERROR_NET_INTERRUPT), some days Chromium
// (ERR_HTTP2_PROTOCOL_ERROR). Try each engine in turn until one gets through.
// Promote a specific engine with ENGINE=firefox|chromium|webkit.
const { chromium, firefox, webkit } = require('playwright');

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

// Kept in sync with ../fetch-stores.js — gaps mean missed stock.
const NATIONWIDE_ZIPS = [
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

// ---------------------------------------------------------------------------
// Browser lifecycle — one warm browser per engine, reused across requests
// ---------------------------------------------------------------------------

const ENGINES = {
  firefox: {
    launcher: firefox,
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:121.0) Gecko/20100101 Firefox/121.0',
  },
  chromium: {
    launcher: chromium,
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  },
  webkit: {
    launcher: webkit,
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  },
};

// Lead with the engine that last got through: attempts that follow blocked
// ones in the same burst can get poisoned (empty/SOLD_OUT) responses.
let lastGoodEngine = null;

function engineOrder() {
  const all = ['firefox', 'chromium', 'webkit'];
  const first = all.includes(process.env.ENGINE)
    ? process.env.ENGINE
    : all.includes(lastGoodEngine)
      ? lastGoodEngine
      : 'firefox';
  return [first, ...all.filter((e) => e !== first)];
}

// Connection resets / stalls from the bot wall — worth retrying on the other
// engine. Anything else (bad SKU, parse errors) is not.
function isEdgeBlock(err) {
  return /ERR_HTTP2_PROTOCOL_ERROR|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_EMPTY_RESPONSE|NS_ERROR_NET_INTERRUPT|NS_ERROR_NET_RESET|Timeout \d+ms exceeded|API returned (403|5\d\d)|timed out|aborted|watchdog/i.test(
    err.message
  );
}

const browserPromises = {};

async function getBrowser(engineName) {
  if (!browserPromises[engineName]) {
    browserPromises[engineName] = ENGINES[engineName].launcher.launch({ headless: HEADLESS });
  }
  let browser = await browserPromises[engineName];
  if (!browser.isConnected()) {
    browserPromises[engineName] = ENGINES[engineName].launcher.launch({ headless: HEADLESS });
    browser = await browserPromises[engineName];
  }
  return browser;
}

async function newContext(browser, userAgent) {
  const context = await browser.newContext({
    userAgent,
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
        lookupInStoreQuantity: true,
        consolidated: false,
        items: [{ sku, condition, quantity: 1 }],
        onlyBestBuyLocations: true,
        pickupTypes: ['UPS_ACCESS_POINT', 'FEDEX_HAL'],
        // showInStore + lookupInStoreQuantity must be true or the API omits
        // pickup availability for store-only (CHECK_STORES) open-box units.
        showInStore: true,
        showOnlyOnShelf: false,
        xboxAllAccess: false,
      };
      try {
        // Akamai tarpits suspected bots (accepts the request, never responds);
        // without a timeout this fetch hangs the whole lookup forever.
        const response = await fetch(
          '/productfulfillment/c/api/2.0/storeAvailability',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(30000),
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

  let lastError;
  for (const engineName of engineOrder()) {
    try {
      const result = await lookupWithEngine(engineName, { sku, zipCode, condition, conditionName });
      lastGoodEngine = engineName;
      return result;
    } catch (e) {
      lastError = e;
      console.error(`  ${engineName}: ${e.message.split('\n')[0]}`);
      // Evict the cached browser: a hung or dead launch promise would
      // otherwise be reused (and hang) on every subsequent request.
      const stale = browserPromises[engineName];
      delete browserPromises[engineName];
      if (stale) stale.then((b) => b.close()).catch(() => {});
      if (!isEdgeBlock(e)) break;
    }
  }
  throw lastError;
}

async function lookupWithEngine(engineName, { sku, zipCode, condition, conditionName }) {
  // Watchdog: no single attempt may outlive 100s (the Worker aborts its relay
  // call at 120s). It must cover browser launch too — a wedged launch would
  // otherwise hang the request with no timeout at all. Closing the context in
  // `finally` force-rejects any still-pending Playwright call, so a tarpitted
  // page can't leak contexts or wedge the relay.
  let watchdog;
  const timedOut = new Promise((_, reject) => {
    watchdog = setTimeout(() => reject(new Error('lookup exceeded 100s watchdog')), 100000);
  });

  let context = null;
  try {
    return await Promise.race([
      (async () => {
        const browser = await getBrowser(engineName);
        context = await newContext(browser, ENGINES[engineName].userAgent);
        const page = await context.newPage();
        return doLookup(page, { sku, zipCode, condition, conditionName });
      })(),
      timedOut,
    ]);
  } finally {
    clearTimeout(watchdog);
    if (context) await context.close().catch(() => {});
  }
}

async function doLookup(page, { sku, zipCode, condition, conditionName }) {
  // Step 1: resolve product path from the product page itself.
  // (api.bestbuy.com/click redirects get reset by BB's edge; the /site/{sku}.p
  // page loads fine and redirects to the canonical URL.)
  let resolvedPath;
  await page.goto(`https://www.bestbuy.com/site/${sku}.p?skuId=${sku}`, {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  const match =
    page.url().match(/\/product\/([^?]+?)\/sku\//) ||
    page.url().match(/\/product\/([^?]+)/);
  if (match) resolvedPath = match[1];

  // Step 2: load open-box page if we have a path; otherwise the product page
  // we're already on is a sufficient first-party session for the API call.
  if (resolvedPath) {
    const openBoxUrl = `https://www.bestbuy.com/product/${resolvedPath}/sku/${sku}/openbox?condition=${conditionName}`;
    await page.goto(openBoxUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  }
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
