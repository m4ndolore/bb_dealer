# Full Cloudflare Migration (Best Buy First)

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Migrate the Tech Deal Finder app from a local Node.js server to Cloudflare Pages (frontend) + Workers (API), starting with Best Buy only. Micro Center and AAFES to follow later using Stagehand.

**Architecture:** The existing monolithic `server.js` (embedded HTML + API endpoints + Playwright subprocesses) becomes: (1) a static `index.html` served by CF Pages, (2) a single CF Worker that handles all `/api/*` routes — products, store availability, and store inventory. The Best Buy adapter is rewritten to use native `fetch()` instead of Node `https.get`. File-based cache is replaced by CF KV. The store availability Worker we already deployed gets folded into the main Worker.

**Tech Stack:** Cloudflare Pages, Cloudflare Workers, CF KV, wrangler CLI

---

## Task 1: Extract the frontend HTML to a static file

**Files:**
- Create: `public/index.html`

**Step 1: Extract the HTML template from server.js**

The frontend lives at server.js lines 146–666 as a template literal assigned to `const HTML`. Extract this entire string (without the backtick delimiters) to `public/index.html`.

One key change: the frontend currently calls relative API paths (`/api/products`, `/api/openbox-stores/...`). In CF Pages with a Worker, these need to route to the Worker. CF Pages Functions or a Worker mounting on the same domain handles this transparently — relative paths continue to work. No URL changes needed in the frontend.

```bash
mkdir -p public
```

Extract the HTML from server.js. The content starts after `` const HTML = ` `` (line 146) and ends before `` `; `` (line 666). Copy this to `public/index.html`.

**Important:** The template literal contains escaped backticks (`\``) for template literals within the frontend JS. When extracting to a real HTML file, un-escape these — change `\`` back to `` ` `` throughout. This is critical or the frontend JS will break.

**Step 2: Verify the HTML is valid**

Open `public/index.html` in a browser directly (as a file). The page should render the layout (it won't load data since the API isn't available, but the HTML/CSS/JS should parse without errors). Check the browser console for syntax errors.

**Step 3: Commit**

```bash
git add public/index.html
git commit -m "feat: extract frontend HTML to static file for CF Pages"
```

---

## Task 2: Create the unified API Worker

**Files:**
- Create: `worker/src/api.js` — all API route handlers
- Modify: `worker/src/index.js` — main router that dispatches to handlers
- Modify: `worker/wrangler.toml` — add KV binding, secrets

The Worker handles these Best Buy endpoints:
- `GET /api/products` — fetch deals from BB Open Box + Clearance APIs
- `GET /api/openbox-stores/:sku` — proxy to storeAvailability (already built)
- `GET /api/stores/:sku` — BB public store inventory API

Endpoints we're **dropping for now** (Playwright-dependent, will add later with Stagehand):
- `POST /api/find-stock` — bulk availability sweep (uses Playwright)
- `GET /api/store-scan` — store-pinned search (uses Playwright)
- `GET /api/microcenter-stores/:id` — MC store lookup (uses Playwright)

**Step 1: Create KV namespace**

```bash
cd worker
npx wrangler kv namespace create DEAL_CACHE
# Note the ID from output — add to wrangler.toml
```

**Step 2: Update `worker/wrangler.toml`**

```toml
name = "bestbuy-store-availability"
main = "src/index.js"
compatibility_flags = ["nodejs_compat"]
compatibility_date = "2026-05-30"

[vars]
# Non-secret config
CACHE_TTL_SECONDS = "3600"

[[kv_namespaces]]
binding = "DEAL_CACHE"
id = "<id-from-step-1>"
```

The `BESTBUY_API_KEY` secret is set via:
```bash
npx wrangler secret put BESTBUY_API_KEY
# Paste the key when prompted
```

**Step 3: Create `worker/src/api.js`**

This file contains all the business logic — ported from `adapters/bestbuy.js`, `lib/normalize.js`, `lib/categories.js`, and the server.js endpoint handlers. Key changes from the Node version:

- `https.get()` → `fetch()`
- `lib/cache.js` (fs-based) → KV `get`/`put`
- `require()` → `import` or inline
- No `child_process`, no Playwright
- Source filter: only `bestbuy` (no `aafes`, `microcenter` for now)
- The store availability logic (from `worker/src/index.js`) is folded in

The file should export handler functions: `handleProducts(request, env)`, `handleStoreAvailability(request, env)`, `handleStores(request, env)`.

**Porting `adapters/bestbuy.js`**: The adapter has 3 fetch patterns:
1. `fetchCategoryOffers` — calls `https://api.bestbuy.com/beta/products/openBox(categoryId=...)` with pagination
2. `fetchClearanceProducts` — calls `https://api.bestbuy.com/v1/products(categoryPath.id=...&clearance=true)` with pagination
3. `fetchDealsBySearch` — calls `https://api.bestbuy.com/v1/products(search=...&clearance=true)` with pagination

All use the same pattern: paginated fetch with 1s delay, 3s backoff on 403. Replace the Node `https.get` helper with native `fetch`. The `normalizeOffer` and `normalizeClearanceProduct` functions are pure JS and can be copied as-is. Same for `parseProcessor`, `parseModelType`, `parseBrand` from `adapters/bestbuy.js` and `createDeal` from `lib/normalize.js` and `detectCategory` from `lib/categories.js`.

**Caching**: Instead of `lib/cache.js` writing JSON files, use KV:
```js
// Read cache
const cached = await env.DEAL_CACHE.get('bestbuy', { type: 'json' });
if (cached && (Date.now() - cached.timestamp) < cacheTtl) {
  return cached.deals;
}

// Write cache
await env.DEAL_CACHE.put('bestbuy', JSON.stringify({
  timestamp: Date.now(),
  deals
}));
```

**Step 4: Update `worker/src/index.js` as the router**

```js
import { handleProducts, handleStoreAvailability, handleStores } from './api.js';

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

    return new Response('Not found', { status: 404 });
  },
};
```

**Step 5: Commit**

```bash
git add worker/
git commit -m "feat: unified API Worker with products, store availability, and stores endpoints"
```

---

## Task 3: Port the Best Buy adapter to Worker-compatible code

**Files:**
- Create: `worker/src/bestbuy.js` — the adapter logic (fetch deals from BB APIs)
- Create: `worker/src/normalize.js` — deal normalization (from `lib/normalize.js`)
- Create: `worker/src/categories.js` — category detection (from `lib/categories.js`)

These are direct ports of existing pure-JS modules with two changes:
1. `require()` → ESM `import/export`
2. `https.get` → `fetch()`
3. `fs`-based cache → KV binding passed as parameter

**Step 1: Port `lib/categories.js` to `worker/src/categories.js`**

Read `lib/categories.js` and copy it, converting `module.exports` to `export`. This is pure JS — no Node APIs used.

**Step 2: Port `lib/normalize.js` to `worker/src/normalize.js`**

Same approach. Read `lib/normalize.js`, convert to ESM. This references `detectCategory` — update the import.

**Step 3: Port `adapters/bestbuy.js` to `worker/src/bestbuy.js`**

This is the biggest port. Key changes:
- Replace the Node `https.get` fetch helper with native `fetch()`
- Replace `const cache = require('../lib/cache')` with KV operations passed via `env.DEAL_CACHE`
- Import from local ESM modules instead of `require`
- Add the sold-out clearance filter (already in the current adapter)
- Only export `fetchDeals(apiKey, env)` — the `env` param gives access to KV

**Step 4: Commit**

```bash
git add worker/src/bestbuy.js worker/src/normalize.js worker/src/categories.js
git commit -m "feat: port Best Buy adapter and helpers to Worker-compatible ESM"
```

---

## Task 4: Wire up the API handler implementations

**Files:**
- Modify: `worker/src/api.js` — implement the three handlers using the ported adapter

**Step 1: Implement `handleProducts`**

```js
import { fetchDeals } from './bestbuy.js';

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
      errors: []
    });
  } catch (e) {
    return Response.json({
      products: [],
      sources: { bestbuy: { count: 0, error: e.message, success: false } },
      errors: [{ source: 'bestbuy', error: e.message }]
    });
  }
}
```

**Step 2: Implement `handleStoreAvailability`**

Move the existing store availability logic from `worker/src/index.js` into this handler. Same code, just wrapped in a function.

**Step 3: Implement `handleStores`**

Port the `/api/stores/:sku` handler from server.js (lines 973-1094). Replace the Node `https.get` fetch helper with native `fetch()`. Convert sequential zip loop with delays to parallel `Promise.all` (like we did for store availability).

**Step 4: Commit**

```bash
git add worker/src/api.js
git commit -m "feat: wire up products, store availability, and stores API handlers"
```

---

## Task 5: Deploy and test the unified Worker

**Files:**
- No file changes — deployment and testing

**Step 1: Deploy**

```bash
cd worker && npx wrangler deploy
```

**Step 2: Test all endpoints**

```bash
# Health
curl https://bestbuy-store-availability.defensebuilders.workers.dev/health

# Products (will be slow first time — fetches from BB API)
curl https://bestbuy-store-availability.defensebuilders.workers.dev/api/products

# Store availability
curl "https://bestbuy-store-availability.defensebuilders.workers.dev/api/openbox-stores/6593548?zipCode=10001&condition=3"

# Store inventory
curl "https://bestbuy-store-availability.defensebuilders.workers.dev/api/stores/6593548?postalCode=10001&nationwide=true"
```

**Step 3: Verify `/api/products` response shape**

The response should match what the frontend expects:
```json
{
  "products": [...],
  "sources": { "bestbuy": { "count": N, "success": true } },
  "errors": []
}
```

Each product in `products` should have: `id`, `source`, `category`, `name`, `brand`, `originalPrice`, `currentPrice`, `discount`, `savings`, `condition`, `availability`, `url`, `image`, `sku`, `processor`, `modelType`, `screenSize`, `ram`, `storage`.

---

## Task 6: Deploy the frontend to CF Pages

**Files:**
- Possibly modify: `public/index.html` — update API URLs if needed

**Step 1: Update the frontend API base URL**

The frontend currently uses relative URLs (`/api/products`). For CF Pages + Worker on separate subdomains, we need to either:

**Option A (recommended):** Use CF Pages Functions to proxy API calls to the Worker. Create `functions/api/[[path]].js`:
```js
export async function onRequest(context) {
  const url = new URL(context.request.url);
  const workerUrl = context.env.API_WORKER_URL || 'https://bestbuy-store-availability.defensebuilders.workers.dev';
  const apiPath = url.pathname; // already starts with /api/
  const target = `${workerUrl}${apiPath}${url.search}`;
  return fetch(target, context.request);
}
```

**Option B:** Set the Worker as a route on the same domain (requires a custom domain on CF).

**Option C:** Hardcode the Worker URL in the frontend and add CORS headers to the Worker.

Go with Option A (Pages Functions proxy) — it keeps relative URLs working and avoids CORS.

**Step 2: Create the Pages Function proxy**

```bash
mkdir -p functions/api
```

Create `functions/api/[[path]].js` as shown above.

**Step 3: Deploy to CF Pages**

```bash
npx wrangler pages project create tech-deal-finder
npx wrangler pages deploy public/ --project-name tech-deal-finder
```

Or configure via `wrangler.toml` for Pages:
```toml
# pages-wrangler.toml (separate from worker wrangler.toml)
name = "tech-deal-finder"
pages_build_output_dir = "public"
compatibility_date = "2026-05-30"

[vars]
API_WORKER_URL = "https://bestbuy-store-availability.defensebuilders.workers.dev"
```

**Step 4: Set the API_WORKER_URL secret/var for Pages Functions**

```bash
npx wrangler pages secret put API_WORKER_URL --project-name tech-deal-finder
# Enter: https://bestbuy-store-availability.defensebuilders.workers.dev
```

**Step 5: Test the deployed Pages site**

Open `https://tech-deal-finder.pages.dev` in a browser. Verify:
- Page loads (HTML/CSS renders)
- Deals load (calls /api/products → Pages Function → Worker → BB API)
- Find Stock button works (calls /api/openbox-stores → Pages Function → Worker → BB API)

**Step 6: Commit**

```bash
git add public/ functions/
git commit -m "feat: deploy frontend to CF Pages with API proxy"
```

---

## Task 7: Add CORS headers to the Worker (fallback)

**Files:**
- Modify: `worker/src/index.js`

Add CORS headers so the Worker can be called from any origin (useful for local dev, direct Worker access, etc.):

```js
function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}
```

Handle OPTIONS preflight and add headers to all responses.

**Step 1: Add CORS to the Worker router**

In the `fetch` handler, add at the top:
```js
if (request.method === 'OPTIONS') {
  return new Response(null, { headers: corsHeaders() });
}
```

And wrap each `Response.json()` call to include CORS headers.

**Step 2: Deploy and verify**

```bash
cd worker && npx wrangler deploy
```

**Step 3: Commit**

```bash
git add worker/src/index.js
git commit -m "feat: add CORS headers to Worker for cross-origin access"
```

---

## Notes

### What's not migrated (requires Stagehand later)
- **Micro Center adapter** — Playwright-based scraping
- **AAFES adapter** — Playwright response interception
- **`/api/find-stock`** — bulk availability (Playwright `bestbuyAvailability.js`)
- **`/api/store-scan`** — store-pinned search (Playwright)
- **`/api/microcenter-stores`** — MC store lookup (Playwright subprocess)

These all need browser automation. CF Stagehand (Browser Run + AI) or Browser Run with Playwright can handle these once we confirm MC/AAFES sites don't block CF IPs.

### Worker CPU time limits
- Free plan: 10ms CPU time per request (wall clock can be longer for async I/O)
- Paid plan: 30s CPU time
- The `/api/products` endpoint fetches multiple pages from BB API — this is I/O bound, so CPU time is minimal, but wall clock can be 10-30s. This should work within limits since `fetch()` waits are not counted as CPU time.

### KV cache behavior
- KV has eventual consistency (reads may be stale for ~60s)
- We use 1-hour TTL for deals — this is fine
- KV `put` with `expirationTtl` can auto-expire entries:
  ```js
  await env.DEAL_CACHE.put('bestbuy', data, { expirationTtl: 3600 });
  ```

### Local development
After migration, local dev uses:
```bash
cd worker && npx wrangler dev
# Worker runs at localhost:8787

# To test frontend locally, serve public/ with any static server:
npx serve public/ -l 3000
# Frontend at localhost:3000 → API at localhost:8787 (need CORS or proxy)
```

### Domain setup (future)
To serve everything from one domain (e.g., `deals.defensebuilders.com`):
1. Add custom domain to CF Pages
2. Add Worker route for `/api/*` on the same domain
3. No proxy needed — same-origin requests
