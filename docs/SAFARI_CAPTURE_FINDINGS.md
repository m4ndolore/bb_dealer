# Safari availability captures — September 15, 2026

Raw HAR files and extracted page data remain in ignored `cache/`. Do not commit
or print them; they contain account/session data.

## Initial captures (superseded pickup file)

These observations describe the first files, before the pickup capture was replaced.

### Verified observations

- `bestbuy-safari.har`: 293 requests, beginning with the cart page. Embedded
  `cartOrderInit` data identifies SKU **6565873**, **EXCELLENT**, selected
  fulfillment **inStorePickup**, store **852 / Aiea / 96701**. This records the
  selected cart fulfillment, not an independent live inventory confirmation.
- Neither HAR contains a `storeAvailability` request.
- `bestbuy-safari-ship.har`: the product page for SKU **6397846** contains Apollo
  server-rendered GraphQL query/response data. Its query uses
  `productBySkuId(skuId:, openBoxCondition:)` and `fulfillmentOptions(input:)`.
- For this captured Excellent offer, **GraphQL `openBoxCondition` is integer 2**
  and the response condition is `OPEN_BOX_EXCELLENT`. This does not establish
  codes for other conditions or justify changing legacy REST codes globally.
- Pickup input includes `storeId`, `searchNearby: true`, and
  `showNearbyLocations: false`. The capture's selected store is **839**, while
  its server-rendered queries contain destination ZIPs **93245** and **55423**.
  Do not assume that capture represents Hawaii inventory.
- Captured fulfillment reports shipping eligible, `ADD_TO_CART`, and pickup
  fields with `pickupEligible: true`, `instoreInventoryAvailable: false`, and
  `quantity: null`. Pickup eligibility alone is not proof of on-shelf stock.
- Nearby locations are not included in those captured responses.

## Replay results

A minimal read-only GraphQL query to `/gateway/graphql` timed out after 20 seconds
without cookies. A retry with the captured `x-client-id` application header also
timed out. No cookies, account tokens, or cart mutations were sent. These tests
neither establish a working replay nor prove the minimal query schema is valid.

## Next capture

Open the Network inspector before interacting with the product page. Enable
Preserve Log, clear the current log, reload, choose Excellent, open pickup/store
selection, and switch to Aiea. Export before navigating to the cart. We need the
actual successful request and response for the store selector.

## Safe inspection

```sh
env -u NODE_OPTIONS node scripts/inspect-safari-fulfillment.cjs cache/bestbuy-safari.har
env -u NODE_OPTIONS node scripts/inspect-safari-fulfillment.cjs cache/bestbuy-safari-ship.har
```

The inspector parses embedded data without executing captured JavaScript, and
prints only selected inventory fields. The application lookup is unchanged until
its replacement has a verified successful request/response.


## Replacement pickup capture

The replacement `bestbuy-safari.har` contains 360 requests and one actual
`POST /productfulfillment/c/api/2.0/storeAvailability` with HTTP 200.
The body requests SKU 6565873, ZIP 96801, condition string `"2"`, quantity 1,
itemSeqNumber `"3"`, reservationToken null, and empty services/accessories.
Its cart state identifies the product as Excellent. Thus condition 2 is also
observed for Excellent in this REST flow; the old Excellent=3 mapping is suspect.
Do not infer the remaining condition mappings without evidence.

The response declares JSON, 3378 bytes, but the HAR omits its content.text.
A cookie-free replay with the captured payload and ordinary Safari headers
returned HTTP 200 with null condition, SOLD_OUT, and zero locations. The
successful browser's response content is still needed to compare results.

Network navigation can clear prior entries unless Preserve Log is checked.
Export before entering the cart, after the store selector finishes loading,
to preserve the response body as well as the request.


## Complete capture and controlled replay

The subsequent replacement has 610 entries and includes a 3378-byte successful
storeAvailability response: SKU 6565873, condition "2", ADD_TO_CART, three nearby
stores, and one available unit at store 852. Captured page configuration explicitly
maps Fair=0, Good=1, Excellent=2. The shared core and local/generated frontend now
use this mapping; Cloudflare stock keys use cloud:v2:stores to avoid stale labels.

Controlled replay results from the laptop:

- Exact payload without cookies: HTTP 200, null condition, SOLD_OUT, no stores.
- Captured session cookies: HTTP 200, condition 2, ADD_TO_CART, Aiea quantity 1.
- Only routing cookies: null condition / no stock.
- Only location cookies: null condition / no stock.
- Combined anti-bot cookies (_abck, ak_bmsc, bm_s, bm_so, bm_sz, bm_lso, bm_mi):
  correct Aiea stock, with no login/account cookies.
- Individually testing _abck, ak_bmsc, or the bm_* group did not reproduce stock.

This establishes session-dependent behavior for this SKU and time. It does not
establish cookie lifetime, transferability to Cloudflare, or unattended renewal.
No Safari cookies have been added to the Worker or committed to source.

A fresh cookie-free HTTP request issued bm_s, bm_so and bm_sz cookies. Replaying
with those newly issued cookies still returned null condition and no stores;
plain HTTP warm-up is therefore insufficient in this test. The updated parser
was also run against the actual HAR response and verified Aiea quantity 1.
# Fresh-browser follow-up — September 15, 2026

`env -u NODE_OPTIONS node scripts/probe-fresh-browser.cjs` used a new headed
Chromium profile and the captured public product URL/request body. It did not
copy Safari cookies. Actual output:

```text
Temporary Chromium opened; no existing profile or Safari cookies used.
Fresh browser availability HTTP 200
Temporary Chromium closed.
Best Buy did not identify the open-box condition; availability is unverified
```

The result does not establish that a fresh session can obtain validated inventory.
An optional Browserless residential session probe is now prepared; no provider
credential was available, so no live provider result is claimed.
