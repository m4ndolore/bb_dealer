# Deploying to Cloudflare Pages

This repo runs in two modes:

- **Local Node** (`npm start`) — original `server.js` + Playwright. Unchanged.
- **Cloudflare Pages** — static SPA in `public/` + Pages Functions in `functions/` + a separate Cron Worker in `workers/refresh-cron/`.

## Cost / plan requirements

- **Workers Paid plan ($5/mo)** is required because the openbox-stores, microcenter-stores, find-stock, and store-scan endpoints use [Cloudflare Browser Rendering](https://developers.cloudflare.com/browser-rendering/), which is not available on the Workers Free plan.
- The Browser Rendering allowance on the Paid plan is 10 hours/month. Each `openbox-stores` call uses ~10–15s of browser time; budget accordingly.
- `/api/products`, `/api/stores/:sku`, the cron Worker, and KV usage all stay within free-tier limits.

## One-time setup

1. **Install dev dependencies**
   ```bash
   npm install
   ```
2. **Log in to Cloudflare**
   ```bash
   npx wrangler login
   ```
3. **Create the KV namespace**
   ```bash
   npx wrangler kv namespace create DEALS_CACHE
   npx wrangler kv namespace create DEALS_CACHE --preview
   ```
   Copy the `id` and `preview_id` from the output into BOTH `wrangler.toml` and `workers/refresh-cron/wrangler.toml`, replacing the `REPLACE_WITH_KV_*` placeholders.
4. **Enable Browser Rendering** on your account (Workers & Pages → Browser Rendering → Enable).
5. **Create the Pages project**
   ```bash
   npx wrangler pages project create bb-dealer --production-branch main
   ```

## Configure secrets

For the Pages project:
```bash
npx wrangler pages secret put BESTBUY_API_KEY
npx wrangler pages secret put ADMIN_TOKEN          # any random string
```

For the cron Worker (separate secret store):
```bash
cd workers/refresh-cron
npx wrangler secret put BESTBUY_API_KEY
npx wrangler secret put ADMIN_TOKEN
cd ../..
```

## Deploy

```bash
# Pages (frontend + API functions)
npm run cf:deploy

# Cron worker (refreshes products cache every 6h)
npm run cf:deploy-cron
```

## First-time cache warm-up

The cron runs every 6 hours; you may not want to wait for the first tick.

Trigger an immediate refresh against the cron Worker:
```bash
curl "https://bb-dealer-refresh.<your-subdomain>.workers.dev/?token=$ADMIN_TOKEN"
```

Or hit the Pages admin endpoint (this can time out on cold KV — the cron path is more reliable):
```bash
curl -X POST "https://bb-dealer.pages.dev/api/admin/refresh" \
  -H "X-Admin-Token: $ADMIN_TOKEN"
```

## Local dev (Cloudflare runtime)

```bash
# Run Pages Functions locally (uses Wrangler's miniflare)
npm run cf:dev
```

For secrets in dev, create `.dev.vars`:
```
BESTBUY_API_KEY=xxxxxxxxxx
ADMIN_TOKEN=local-dev-token
```

Note: the BROWSER binding is mocked in `wrangler pages dev`. To test the scrapers end-to-end you need to deploy to a preview or Pages production deployment.

## Endpoint map

| Method | Path | Backend | Notes |
|--------|------|---------|-------|
| GET | `/api/products` | KV | Reads cron-populated cache. Falls back to in-process refresh if cold. |
| GET | `/api/stores/:sku?postalCode=&nationwide=` | Best Buy public API | Pure fetch, no browser. |
| POST | `/api/find-stock` | Browser Rendering + BB API | Body `{skus, conditions, maxZips}`. Capped at 12 zips on CF (vs 80 on Node). |
| GET | `/api/store-scan?storeId=&q=&ram=` | Browser Rendering | Scrapes BB store-pinned search. |
| GET | `/api/openbox-stores/:sku?zipCode=&condition=` | Browser Rendering + BB internal API | Sweeps 3 nationwide zips (vs 5 on Node). |
| GET | `/api/microcenter-stores/:id?zipCode=&url=` | Browser Rendering | Reads `window.inventory` from the product page. |
| POST | `/api/admin/refresh` | KV writer | Manual cache refresh. Requires `X-Admin-Token`. |

## What's NOT ported

The Cloudflare path only refreshes **Best Buy** products into the KV cache. The Micro Center and AAFES product-list adapters require many minutes of browser scraping per refresh; running them on Browser Rendering would burn through the 10h/mo budget within days. They still work locally via `node server.js`.

The on-demand Micro Center and Best Buy openbox store-availability endpoints DO work on Cloudflare — those are single-page scrapes per request.
