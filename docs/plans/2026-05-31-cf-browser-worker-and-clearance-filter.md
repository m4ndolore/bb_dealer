# Cloudflare Browser Run Worker + Clearance Sold-Out Filter

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Move the Best Buy store availability scraping to a Cloudflare Worker with Browser Run (eliminating local Playwright/Firefox dependency), and filter out sold-out clearance items from deal results.

**Architecture:** Deploy a Cloudflare Worker that accepts SKU/zip/condition, launches a remote Chromium browser via CF Browser Run, navigates to Best Buy to establish a session, calls the `storeAvailability` API from the page context, and returns store results. The local server's `/api/openbox-stores/:sku` handler switches from spawning a local `fetch-stores.js` subprocess to calling this Worker endpoint. Separately, the Best Buy adapter filters out clearance products where both `onlineAvailability` and `inStoreAvailability` are false.

**Tech Stack:** Cloudflare Workers, `@cloudflare/playwright`, wrangler CLI, existing Node.js server

---

## Task 1: Scaffold the Cloudflare Worker project

**Files:**
- Create: `worker/wrangler.toml`
- Create: `worker/src/index.js`
- Create: `worker/package.json`

**Step 1: Create the worker directory and config**

```bash
mkdir -p worker/src
```

**Step 2: Create `worker/package.json`**

```json
{
  "name": "bestbuy-store-availability",
  "version": "1.0.0",
  "private": true,
  "scripts": {
    "dev": "wrangler dev",
    "deploy": "wrangler deploy"
  },
  "dependencies": {
    "@cloudflare/playwright": "^1.3.0"
  }
}
```

**Step 3: Create `worker/wrangler.toml`**

```toml
name = "bestbuy-store-availability"
main = "src/index.js"
compatibility_flags = ["nodejs_compat"]
compatibility_date = "2026-05-30"

[browser]
binding = "BROWSER"
```

**Step 4: Create minimal `worker/src/index.js` with health check**

```js
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return Response.json({ ok: true });
    }

    return new Response('Not found', { status: 404 });
  },
};
```

**Step 5: Install dependencies**

```bash
cd worker && npm install
```

**Step 6: Verify it runs locally**

```bash
cd worker && npx wrangler dev --local
# In another terminal: curl http://localhost:8787/health
# Expected: {"ok":true}
```

**Step 7: Commit**

```bash
git add worker/
git commit -m "feat: scaffold CF Worker for store availability"
```

---

## Task 2: Implement the store availability endpoint in the Worker

**Files:**
- Modify: `worker/src/index.js`

The Worker endpoint mirrors what `fetch-stores.js` does:
1. Navigate to Best Buy open-box page to establish session/cookies
2. Call the `storeAvailability` API from the page context via `page.evaluate`
3. Parse results and return stores with stock
4. Sweep multiple zip codes for nationwide coverage

**Step 1: Implement the full Worker**

Replace `worker/src/index.js` with:

```js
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
```

**Step 2: Test locally with wrangler dev**

```bash
cd worker && npx wrangler dev
# In another terminal:
curl "http://localhost:8787/api/store-availability?sku=6593548&zipCode=10001&condition=3"
```

Note: Browser Run bindings may not work locally — `wrangler dev` might require `--remote` flag for browser binding to work. If local test fails with binding error, test with:

```bash
cd worker && npx wrangler dev --remote
```

Expected: JSON response with `stores` array (may be empty if no stock, but no crash/error).

**Step 3: Commit**

```bash
git add worker/src/index.js
git commit -m "feat: implement store availability endpoint in CF Worker"
```

---

## Task 3: Deploy the Worker and verify

**Files:**
- No file changes — deployment only

**Step 1: Deploy to Cloudflare**

```bash
cd worker && npx wrangler deploy
```

Expected output: Worker URL like `https://bestbuy-store-availability.<subdomain>.workers.dev`

**Step 2: Verify the deployed Worker**

```bash
# Health check
curl https://bestbuy-store-availability.<subdomain>.workers.dev/health

# Store availability test
curl "https://bestbuy-store-availability.<subdomain>.workers.dev/api/store-availability?sku=6593548&zipCode=10001&condition=3"
```

Expected: JSON response with stores data (or empty stores if no stock, but no 500 error).

**Step 3: Save the Worker URL**

Add the Worker URL to `.env.local`:

```
STORE_WORKER_URL=https://bestbuy-store-availability.<subdomain>.workers.dev
```

---

## Task 4: Update server.js to call the CF Worker instead of local Playwright

**Files:**
- Modify: `server.js` (lines 864-921 — the `/api/openbox-stores/:sku` handler)

**Step 1: Replace the subprocess-spawn handler with a Worker fetch**

Replace the current `/api/openbox-stores/` handler (server.js lines 864-921) with:

```js
  if (url.pathname.startsWith('/api/openbox-stores/')) {
    res.setHeader('Content-Type', 'application/json');

    const sku = url.pathname.split('/api/openbox-stores/')[1];
    const zipCode = url.searchParams.get('zipCode');
    const condition = url.searchParams.get('condition') || '0';

    if (!sku || !zipCode) {
      res.end(JSON.stringify({ error: 'SKU and zipCode required' }));
      return;
    }

    const workerUrl = process.env.STORE_WORKER_URL;
    if (!workerUrl) {
      res.end(JSON.stringify({ error: 'STORE_WORKER_URL not configured', stores: [] }));
      return;
    }

    console.log(`Fetching open-box stores for SKU ${sku}, condition ${condition}, zip ${zipCode} via CF Worker...`);

    try {
      const params = new URLSearchParams({ sku, zipCode, condition });
      const workerRes = await new Promise((resolve, reject) => {
        const proto = workerUrl.startsWith('https') ? https : http;
        proto.get(`${workerUrl}/api/store-availability?${params}`, { timeout: 90000 }, (r) => {
          let data = '';
          r.on('data', chunk => data += chunk);
          r.on('end', () => {
            try {
              resolve(JSON.parse(data));
            } catch (e) {
              reject(new Error('Failed to parse Worker response'));
            }
          });
        }).on('error', reject);
      });

      console.log(`  Found ${workerRes.stores?.length || 0} stores via Worker`);
      res.end(JSON.stringify(workerRes));
    } catch (e) {
      console.log(`  Worker error: ${e.message}`);
      res.end(JSON.stringify({ error: e.message, stores: [] }));
    }
    return;
  }
```

This keeps the same endpoint interface (`/api/openbox-stores/:sku?zipCode=X&condition=Y`) so the frontend needs zero changes.

**Step 2: Add `http` require at the top of server.js if not already present**

Check if `http` is already required (it should be — it's used for the server). No change needed if already there.

**Step 3: Test the integration**

```bash
# Restart server (it reads .env.local on startup)
# Kill existing server first
kill $(lsof -ti:3000) 2>/dev/null; node server.js &

# Test the endpoint
curl "http://localhost:3000/api/openbox-stores/6593548?zipCode=10001&condition=3"
```

Expected: JSON with stores from the CF Worker (proxied through local server).

**Step 4: Test in the browser**

Open http://localhost:3000, find a deal, click "Find Stock" — verify the modal loads stores correctly.

**Step 5: Commit**

```bash
git add server.js .env.local
git commit -m "feat: route store availability through CF Worker instead of local Playwright"
```

---

## Task 5: Filter out sold-out clearance items

**Files:**
- Modify: `adapters/bestbuy.js` (the `normalizeClearanceProduct` function and `fetchDeals`)

The issue: Clearance products with both `onlineAvailability: false` and `inStoreAvailability: false` show up as deals but are actually sold out everywhere.

**Step 1: Add filtering in `fetchDeals` after normalizing clearance products**

In `adapters/bestbuy.js`, in the `fetchDeals` function, after the clearance products loop (~line 438), and again after the search-based deals loop (~line 471), filter out products where both availability flags are false.

The simplest approach: filter at the source before normalizing. In `fetchClearanceProducts` results processing (~line 438-441):

Change:
```js
    for (const product of clearanceProducts) {
      allDeals.push(normalizeClearanceProduct(product));
    }
```

To:
```js
    for (const product of clearanceProducts) {
      if (!product.onlineAvailability && !product.inStoreAvailability) continue;
      allDeals.push(normalizeClearanceProduct(product));
    }
```

And in the search-based deals section (~line 458-461), change:
```js
        if (savings >= 5) {
          allDeals.push(normalizeClearanceProduct(product));
        }
```

To:
```js
        if (savings >= 5) {
          if (!product.onlineAvailability && !product.inStoreAvailability) continue;
          allDeals.push(normalizeClearanceProduct(product));
        }
```

**Step 2: Clear the cache so fresh results are fetched**

```bash
rm -f /Users/paulgarcia/Dev/bestbuy-finder/cache/bestbuy.json
```

(Check the actual cache path — `lib/cache.js` will show where it writes.)

**Step 3: Restart server and verify**

Open http://localhost:3000, refresh deals, confirm that SKU 6535100 (Mac Studio M2 Max) no longer appears (since both availability flags are false).

**Step 4: Commit**

```bash
git add adapters/bestbuy.js
git commit -m "fix: filter out sold-out clearance items from deal results"
```

---

## Task 6: Clean up local Playwright dependency (optional)

**Files:**
- Modify: `package.json` — remove `postinstall` Chromium download if Playwright is no longer needed locally
- Consider: Keep `playwright` dependency if Micro Center or AAFES adapters still use it locally

**Step 1: Check what else uses Playwright locally**

```bash
grep -rn "require.*playwright\|from.*playwright" --include="*.js" .
```

If only `fetch-stores.js` and `services/bestbuyAvailability.js` use Playwright, and those are now handled by the Worker, consider removing the local Playwright dep. If Micro Center or AAFES still use it, keep it.

**Step 2: If safe to remove, update package.json**

Remove the `postinstall` script that downloads Chromium. Keep `playwright` in deps only if still needed.

**Step 3: Commit if changes made**

```bash
git add package.json
git commit -m "chore: remove local Playwright browser downloads"
```

---

## Notes

### CF Browser Run Free Tier
- 10 minutes/day of browser time — each store lookup takes ~15-30s, so ~20-40 lookups/day on free tier
- 3 concurrent browsers max
- 1 new instance every 20 seconds
- This should be fine for personal use; if you hit limits, the paid tier is $0.09/hr

### Future: Cloud Hosting
The Worker is the first piece deployed to Cloudflare. The main server could follow as:
- A Cloudflare Pages project (for the frontend)
- A separate Worker (for the API layer)
- Or stay as a Node.js server on Railway/Render/Fly.io that calls the CF Worker for browser tasks
