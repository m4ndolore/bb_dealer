# Best Buy M4/M5 MacBook Finder

Find open-box M4/M5 MacBook deals at Best Buy with real-time inventory and store availability.

## Features

- Searches Best Buy's Open Box API for M4/M5 MacBooks (Air & Pro)
- Filters by processor, RAM (16GB+, 24GB+, etc.), condition, and availability
- Shows exact pricing and discount percentages
- **Find Stock**: Shows actual stores with open-box inventory near you
- Sorts by discount, price, savings, or RAM

## Setup

1. **Get a Best Buy API key** (free): https://developer.bestbuy.com/
   - Sign up and create an app to get your key

2. **Install dependencies**:
   ```bash
   cd bestbuy-finder
   npm install
   ```
   This will install Playwright and download Chromium automatically.

3. **Set your API key**:
   ```bash
   export BBY_API_KEY="your_api_key_here"
   ```
   Or add to `~/.zshrc` for permanence.

4. **Run the server**:
   ```bash
   npm start
   # or
   node server.js
   ```

5. **Open**: http://localhost:3000 (or set PORT=8080 if 3000 is busy)

## Usage

1. Enter your zip code in the header
2. Browse M4/M5 MacBook open-box inventory
3. Filter by processor, RAM, condition, availability (Ships vs In-Store)
4. Click **"📍 Find Stock"** on in-store items to see which stores have that open-box unit
5. Click **"View →"** to go directly to Best Buy's product page

## Files

- `server.js` - Main Node.js server with embedded HTML/CSS/JS frontend
- `fetch-stores.js` - Playwright script to get open-box store locations
- `package.json` - Dependencies

## How It Works

1. **Product data**: Uses Best Buy's public Open Box API to find M4/M5 MacBooks
2. **Store availability**: Uses Playwright to load the product page in a real browser and capture the store availability data (Best Buy blocks direct API calls from scripts)

node scripts/test-availability.js --sku 6602752 --conditions fair,good,excellent --zip 96734

## Environment Variables

- `BBY_API_KEY` - Required for variant lookups and open-box shipping offers
- `BESTBUY_API_KEY` - Required for existing product deal fetches (still supported for new endpoints if BBY_API_KEY is not set)
- `PORT` - Optional. Server port (default: 3000)

## Inventory APIs

- `POST /api/find-stock`
  - Body: `{ "skus": ["6602747"], "conditions": ["fair","good","excellent"], "seedZips": ["30303"], "maxZips": 40 }`
  - Returns store hits enriched with store metadata and open-box offer summaries.
- `GET /api/store-scan?storeId=2651&q=macbook%20pro&ram=48`
  - Uses a store-pinned search URL to list what is available at a specific store.

## Seed ZIPs

- Default seed list lives in `config/seed-zips.js` (SEED_ZIPS_80).
- Generate a new farthest-point seed list:
  ```bash
  node scripts/generate-seed-zips.js 80
  ```
  Output: `config/generated-seeds.json`

## Quick Tests

```bash
node scripts/test-availability.js --sku 6602747 --conditions fair,good,excellent --zip 30303
node scripts/test-store-scan.js --storeId 2651 --q "macbook pro m4 max 36gb 1tb"
```

## Local revival (September 2026)

Use Node 20+ and keep `BESTBUY_API_KEY` in `.env.local` or `.env` (both ignored).
Do not paste API response metadata or product API links into logs: Best Buy
includes the key in those fields. Environment variables override dotenv files.

```sh
env -u NODE_OPTIONS npm install
env -u NODE_OPTIONS npm start
# Fresh M-series listing, counts, and best discounts:
env -u NODE_OPTIONS npm run find -- --zip 96813 --list-only --limit 5
# Include store checks for the top offers:
env -u NODE_OPTIONS npm run find -- --zip 96813 --limit 5
# Direct-only diagnostic (no GUI); positional arguments still work:
env -u NODE_OPTIONS node fetch-stores.js 6602752 --zip 90001 --condition 0 --mode direct
# Optional broader search:
env -u NODE_OPTIONS node fetch-stores.js 6602752 --zip 96813 --condition 0 --nationwide
```

`--mode auto` tries desktop-header HTTP requests before visible Chromium.
`--headless` selects headless Chromium; `HEADLESS=true` also works. Each HTTP
request has a 15-second deadline and exponential retry backoff (`--retries 0–5`,
default 2). Browser attempts wait for the matching availability response rather
than DOM readiness, have a 60-second navigation deadline, and retry at most once.
The availability route now runs locally and does not require `STORE_WORKER_URL`.
Local ZIP search is the default; nationwide scans are explicitly opt-in and cover
14 metro ZIPs, not every US store. Partial searches include `errors` and
`searchedZips`; a total lookup failure exits the CLI with status 1 and returns
HTTP 502 from the server. Verified empty stock is a successful `status: "empty"`.

The frontend and `/api/products` default to the focused M-series listing at
localhost:3000. Use `/?scope=all` (or `/api/products?scope=all`) for the existing
broad multi-retailer aggregation, which exceeded 240 seconds during verification.
`/api/macbooks` provides a fresh focused M-series listing with counts, using the
same product fields. `npm run find -- --json` outputs structured summary data.
Prices are public offer prices; they are not verified per-store quotes.

Live verification found 280 laptop products, 60 M-series MacBooks and 147 offers.
**Store availability is still unverified on this connection:** the direct endpoint
returns HTTP 200 but `condition: null` and empty locations, while visible Chromium
and Firefox navigation is reset or times out. The finder treats this as an error,
not proof that a product is sold out. No incoming cookie was needed for the direct
HTTP response; that does not establish what a valid stock response requires.

A self-contained Cloudflare path is now available in
[`worker/CLOUDFLARE.md`](worker/CLOUDFLARE.md), with a separate
`worker/wrangler.cloud.toml` configuration. Remote preview verified frontend and
listing delivery; Best Buy still blocks store lookup (HTTP 520 and browser
navigation timeout). No production deployment has been performed.

Run regression checks with `env -u NODE_OPTIONS npm test`.
# Current availability path — September 16, 2026

The finder now tries Best Buy's drawer fulfillment endpoint first:
`GET /gateway/graphql/fulfillment?variables=...`. It works from the laptop and
Gauntlet without browser cookies. ZIP codes resolve through the official Stores
API; pickup and shipping are checked for the requested open-box condition.

```sh
env -u NODE_OPTIONS npm start
env -u NODE_OPTIONS node fetch-stores.js 6397846 --zip 96801 --condition 0 --mode direct
env -u NODE_OPTIONS npm run find -- --zip 96801 --mode direct --limit 3
```

The frontend at http://localhost:3000 shows verified pickup quantities, separate
shipping status, and a notice where nearby inventory lacks a confirmed pickup
quantity. Unknown inventory is not counted as stock. Legacy REST/browser paths
remain fallbacks. `--mode homelab` is an optional SSH path through Gauntlet's Node
helper; it does not need the manual browser container. The default local mode
does not require Gauntlet.

Cloudflare's remote preview still receives HTTP 520 from Best Buy's fulfillment
endpoint. Production deployment has not been performed. See
[drawer findings](docs/DRAWER_FINDINGS.md) and [Cloudflare status](worker/CLOUDFLARE.md).
