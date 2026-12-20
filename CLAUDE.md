# CLAUDE.md

Open-box MacBook finder. Read `README.md` first: it has the topology, deploy
steps and where each piece runs.

## Layout

- `worker/` Cloudflare Worker `bestbuy-finder-cloud`: GUI (`public/index.html`,
  a static file edited directly), API, KV cache, cron.
- `relay/server.js` homelab relay on gauntlet. No dependencies.
- `lib/` shared by both: listing (`macbook-listing.js`), fulfillment request
  and parser (`fulfillment-availability.js`), validation and retry
  (`store-core.js`).

## Constraints

- `www.bestbuy.com` blocks Cloudflare IPs (HTTP 520, Browser Rendering drops).
  Only `api.bestbuy.com` works from the Worker. Stock checks must go through
  the relay.
- From gauntlet, Node `fetch` reaches the fulfillment endpoint; curl stalls.
- The Best Buy API key has a per-second limit. The listing paces pages 1s apart
  and retries the per-second 403 after 3s. The daily-quota 403 is permanent.
- Condition codes: 0=fair, 1=good, 2=excellent.

## Commands

```bash
npm test
cd worker && npm test && npm run check
```
