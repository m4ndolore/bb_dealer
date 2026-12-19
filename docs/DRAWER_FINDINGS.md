# Buying-options drawer findings — September 16, 2026

The manual Gauntlet session provided a working search gallery and “More options”
drawer. Playwright's default evaluation attached to an advertising execution
context; `Page.getFrameTree` plus `Page.createIsolatedWorld` targeted the actual
Best Buy main frame. This inspection issue was separate from upstream blocking.

The drawer uses GET `/gateway/graphql/fulfillment` with JSON in a `variables`
query parameter. No GraphQL query document or persisted-query token is needed:

```json
{"fulfillmentOptionsInput":{"sku":"6397846","condition":"OPEN_BOX_FAIR","shipping":{"destinationZipCode":"96801"},"inStorePickup":{"storeId":"763","searchNearby":true,"showNearbyLocations":true}}}
```

Live cookie-free calls succeeded both from the laptop and Gauntlet's Node runtime.
No session cookies, membership information, HAR data or API key is sent to that
endpoint. The API key is used only at api.bestbuy.com for listings and nearby
store resolution. Nearby stores use the documented `stores(area(ZIP,50))` query:
https://bestbuyapis.github.io/api-documentation/#area-function

## Verified observations

- SKU 6397846, Fair, ZIP 96801: Honolulu 763, quantity 1; shipping unavailable.
- Same SKU, Excellent, ZIP 96801: no verified pickup stock; shipping available.
- Same SKU, Fair, ZIP 10001: Secaucus and Bronx Riverdale each quantity 1.
- Other stores sometimes report `instoreInventoryAvailable: true` but null
  quantity and no pickup date. These are returned separately as uncertain,
  never assigned an invented quantity or advertised as confirmed pickup.
- User's original drawer combined Honolulu pickup with shipping ZIP 93245.
  Programmatic checks explicitly use the requested shipping ZIP instead.
- Listing/summary run: 281 laptops, 58 M-series MacBooks, 152 offers. The top
  three discounts completed availability checks. Earlier counts changed during
  the session as Best Buy's live listing changed.
- Local frontend HTTP 200; both Fair and Excellent API checks succeeded.
- 14 root tests and 12 Worker tests passed. Frontend inline JavaScript parsed.

## Cloudflare limitation

The initial new-path preview failed before network access because Workers does
not support fetch `redirect: "error"`. It now uses `manual` and rejects non-2xx,
so credentials are never forwarded on redirects. After fixing this, a fresh
remote preview returned fulfillment HTTP 520, legacy availability HTTP 520,
and a browser timeout. Overall HTTP 502 in 31.26 seconds. This is a real egress
limitation for the tested Cloudflare path, not evidence that the item is sold out.

The app can stay on Cloudflare, with an authenticated Gauntlet HTTP relay or
scheduled Gauntlet collector supplying stock results. That bridge has not been
deployed. The optional local `homelab` mode uses SSH and the direct Node helper.
No paid browser provider is needed for the verified direct path.

## Cleanup

Manual browser container stopped after inspection; its named profile volume is
retained. Hermes remained active. No production deployment or commit was made.
The local server remains on port 3000. Raw drawer captures stay private under
`/tmp/bestbuy-drawer-capture` inside the stopped container; no cookies were exported.
