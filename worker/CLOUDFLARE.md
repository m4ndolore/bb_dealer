# Self-contained Cloudflare finder

## September 16 update

The Worker now tries the captured GraphQL fulfillment GET endpoint first,
resolving the requested ZIP with the official Stores API. This path works from
the laptop and Gauntlet without cookies or a browser. After correcting Workers'
unsupported `redirect: "error"` option to `manual`, the remote Cloudflare preview
still receives fulfillment HTTP 520. Stock remains unverified from Cloudflare.
The local app is working. Details: `../docs/DRAWER_FINDINGS.md`.

Stock cache keys now use `cloud:v3:stores:`. Shipping availability is returned
separately from pickup stock; uncertain nearby pickup quantities are flagged.
No production deployment was performed. A Gauntlet HTTP relay or collector is
the remaining candidate for keeping the frontend/API/cache/scheduler on CF while
using the verified home-network request path.

`wrangler.cloud.toml` packages the frontend, API, KV cache, scheduled refresh and
Browser Run into **one Worker** named `bestbuy-finder-cloud`. The deployed app has
no dependency on the local server, homelab relay, tunnel, or separate Pages app.
The existing `wrangler.toml` deployment remains available unchanged.

## Verified on September 11, 2026

A real `wrangler dev --remote` preview returned:

- Frontend: HTTP 200.
- Listing: HTTP 200 in 3.54 seconds; 276 laptops, 62 M-series MacBooks, 153 offers.
- Store lookup: HTTP 502 in 29.16 seconds. Direct Best Buy request: HTTP 520.
  Cloudflare Puppeteer navigation timed out after 15 seconds and the matching
  availability response timed out after 25 seconds.

**Store availability is not working from Cloudflare.** The remote browser was
invoked, but Best Buy did not provide a usable response. Changing the hosting
location does not establish store availability. This path surfaces that failure
instead of calling it sold out. It is ready to build and publish, but publication
will not fix the observed upstream restriction.

Cloudflare documents that Browser Run uses Cloudflare IP ranges and identifying
headers, with no per-request IP rotation:
https://developers.cloudflare.com/browser-run/faq/

## Commands

From the project root:

```sh
env -u NODE_OPTIONS npm install
cd worker
env -u NODE_OPTIONS npm ci
env -u NODE_OPTIONS npm test
env -u NODE_OPTIONS npm run check:cloud
env -u NODE_OPTIONS npm run types:cloud
```

The build produces `worker/public/index.html` from the local frontend. Only that
file is uploaded as a static asset; env files and caches are not included. Run the
commands from `worker/` so Wrangler uses its local configuration and secrets.

For a temporary preview (not a production deployment):

```sh
# .dev.vars is ignored; set BESTBUY_API_KEY there for development.
env -u NODE_OPTIONS npx wrangler dev --config wrangler.cloud.toml --remote --port 8799 --test-scheduled
```

`/health` reports the runtime, browser binding and last scheduled-refresh status.
`/api/products` and `/api/macbooks` return cached M-series offers.
`/api/openbox-stores/6602752?zipCode=96813&condition=0` checks one SKU/condition/ZIP.
`/api/store-availability?sku=6602752&zipCode=96813&condition=0` is the legacy alias.

To publish **when ready** (not performed in this session):

```sh
env -u NODE_OPTIONS npx wrangler secret put BESTBUY_API_KEY --config wrangler.cloud.toml
env -u NODE_OPTIONS npm run deploy:cloud
```

Use the replacement API key after rotating the previously exposed key. Verify
`wrangler whoami` before publishing; the configured KV namespace already exists
in the authenticated Merge Combinator account. `.dev.vars` is not a production
secret store; `secret put` configures the deployed Worker.

## Refresh and failure behavior

- Twice-daily cron refreshes the listing, then checks up to `SCHEDULED_STORE_LIMIT`
  top offers (default 3, bounded to 5) at `DEFAULT_ZIP` (default `96813`).
- A failed stock check stops that cron batch, avoiding repeated blocked browsers.
- Listings are fresh for 12 hours and retained for 48 hours. On refresh failure,
  previous data keeps its original timestamp and carries `stale: true`.
- Failed refreshes never extend API content beyond Best Buy's 72-hour cache ceiling.
- The refresh button reloads the current snapshot; routine upstream refreshes belong to the scheduled job.
- Verified stock is cached for five minutes; errors for one minute. Cache keys
  include SKU, ZIP and condition. HTTP 502 errors are never cached as empty stock.
- Listing/status keys start with `cloud:v1:`; stock keys use `cloud:v3:stores:` to avoid overwriting the existing deployment's
  cache. There is no dependency on pre-existing laptop-generated cache data.
- Cron status is retained for 48 hours. This records a partial result when
  listings refresh successfully but stock is blocked.
- Cloudflare mode is focused on Best Buy M-series MacBooks; the broader local
  retailer view remains in the original local/relay deployments.

## Dependency note

`npm audit` reports three high-severity findings in the installed Puppeteer chain
(`@cloudflare/puppeteer` → `@puppeteer/browsers` → `extract-zip`). The advisories
concern ZIP extraction during browser installation. This Worker uses the remote
browser binding and does not download/extract browsers at runtime. No compatible
fix was offered by npm; its proposed fix was a downgrade to SDK 0.0.11. That
unrelated downgrade was not applied. Recheck upstream SDK updates before release.


### Safari diagnosis update (September 15)

A complete Safari capture established the current condition codes: **0 fair,
1 good, 2 excellent**. The Worker and generated frontend now use those codes.
A local replay reproduced one Excellent unit at Aiea using only captured
anti-bot cookies; cookie-free replay still returned unverified data. This has
not established an unattended Cloudflare session. Captured session cookies are
not deployed. Details: `../docs/SAFARI_CAPTURE_FINDINGS.md`.

### Optional managed-browser experiment (not yet live-tested)

A fresh local headed Chromium session also returned HTTP 200 with an unidentified
condition on September 15. The temporary browser was closed. Native Cloudflare
and fresh local browsers have not reproduced the validated Safari session.

`src/browserless-probe.js` prepares a single Browserless Function API request
with a sticky US residential proxy. It uses a fresh provider session, visits
Best Buy and calls availability in that same browser. It sends no Safari cookies,
HAR data, login credentials or Best Buy API key. This is a candidate workaround,
not verified inventory support. It is deliberately not connected to public
routes or cron jobs, and makes no automatic retries. Provider usage is billable
according to your account plan; the remote session has a 60-second timeout.

If using Browserless, put `BROWSERLESS_TOKEN` into ignored `worker/.dev.vars`
locally (never paste the token into chat), then run from the project root:

```sh
env -u NODE_OPTIONS node scripts/probe-managed-browser.mjs 6565873 96801 2
```

Without a token it exits before making a request. The transport is standard
Worker-compatible fetch; it can be connected to the Worker after a successful
live test. The app's frontend, listing, cache and scheduling remain on Cloudflare;
this option would make browser execution an external dependency.

Provider references:
- https://docs.browserless.io/rest-apis/function
- https://docs.browserless.io/baas/bot-detection/proxies
