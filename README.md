# Open-Box MacBook Finder

A web app that lists Best Buy open-box M-series MacBooks by discount and shows
which nearby stores have the unit in stock.

**App:** https://bestbuy-finder-cloud.defensebuilders.workers.dev (Cloudflare Access login)

## How it works

```
Browser ──> Worker (worker/) ──> api.bestbuy.com          listings, nearest store
                    │
                    └──> gauntlet tunnel ──> relay (relay/) ──> www.bestbuy.com fulfillment
```

- **Worker** (`worker/`, Cloudflare name `bestbuy-finder-cloud`): serves the GUI
  (`worker/public/index.html`), `/api/products`, `/api/openbox-stores/:sku` and
  `/health`. The listing is cached in KV and refreshed at 00:30 and 12:30 UTC.
- **Relay** (`relay/server.js`): Best Buy blocks `www.bestbuy.com` from
  Cloudflare IPs, so the stock request runs on gauntlet from the home IP. It
  is one cookie-free GET to the fulfillment endpoint. No browser, no API key.
  It listens on `127.0.0.1:8792` and is published as
  `bb-relay.mergecombinator.com` by gauntlet's Cloudflare tunnel. Every request
  needs the `x-relay-secret` header.

Stock results: `stores` have a confirmed pickup quantity; `uncertainStores`
report inventory without a quantity; `shipping.available` is separate.

## Develop

```bash
npm test                      # lib + relay
cd worker && npm install && npm test
cd worker && npx wrangler dev # GUI on localhost; put secrets in worker/.dev.vars
```

## Deploy

Worker, from `worker/`:

```bash
npx wrangler secret put BESTBUY_API_KEY
npx wrangler secret put RELAY_URL       # https://bb-relay.mergecombinator.com
npx wrangler secret put RELAY_SECRET    # same value as on gauntlet
npm run deploy
```

Relay: runs on gauntlet as the `bestbuy-relay` user service from the checkout
at `~/Dev/bestbuy-finder`, defined in the dotfiles repo
(`modules/bestbuy-relay.nix`). Secret: `~/.secrets/bestbuy-relay.env` with
`RELAY_SECRET=`. To update it: `git pull` there, then
`systemctl --user restart bestbuy-relay`.
