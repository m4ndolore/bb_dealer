import { json, jsonError } from '../../_lib/http.js';
import { launchBrowser, newPreparedPage, DEFAULT_UA } from '../../_lib/browser.js';

const CONDITION_NAMES = { '0': 'fair', '1': 'satisfactory', '2': 'good', '3': 'excellent' };

// We keep the nationwide sweep narrow on Cloudflare (vs. 5 zips on the local
// Playwright script) so the function fits within the 30s wall-clock budget.
const NATIONWIDE_ZIPS = ['10001', '90001', '60601'];

function extractAvailableStores(result) {
  if (!result?.ispu?.items?.[0]?.locations || !result?.ispu?.locations) return [];
  const detailMap = {};
  for (const s of result.ispu.locations) detailMap[s.id] = s;

  const out = [];
  for (const loc of result.ispu.items[0].locations) {
    const av = loc?.availability;
    if (!av || !(av.availablePickupQuantity > 0)) continue;
    const d = detailMap[loc.locationId];
    if (!d) continue;
    out.push({
      id: d.id,
      name: d.name,
      address: d.address,
      city: d.city,
      state: d.state,
      zipCode: d.zipCode,
      phone: d.phone,
      distance: d.distance,
      quantity: av.availablePickupQuantity,
      pickupDate: av.minDate,
    });
  }
  return out;
}

async function resolveProductPath(sku) {
  // Best Buy click endpoint redirects to the product page. Following the redirect
  // with the Workers fetcher avoids a browser navigation (saves ~5s).
  const r = await fetch(`https://api.bestbuy.com/click/-/${sku}/pdp`, {
    redirect: 'follow',
    headers: { 'user-agent': DEFAULT_UA },
  });
  const m = r.url.match(/\/product\/([^?]+)/);
  return m ? m[1] : null;
}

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
      const r = await fetch('/productfulfillment/c/api/2.0/storeAvailability', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!r.ok) return { error: `API returned ${r.status}` };
      return r.json();
    },
    { sku, zipCode, condition },
  );
}

// GET /api/openbox-stores/:sku?zipCode=XXXXX&condition=0
export async function onRequestGet({ params, request, env }) {
  const sku = params.sku;
  const url = new URL(request.url);
  const zipCode = url.searchParams.get('zipCode');
  const condition = url.searchParams.get('condition') || '0';
  if (!sku || !zipCode) return jsonError('SKU and zipCode required', 400);

  const conditionName = CONDITION_NAMES[condition] || 'fair';
  let browser;
  try {
    const productPath = await resolveProductPath(sku);
    if (!productPath) return jsonError('Could not resolve product path', 404);

    browser = await launchBrowser(env);
    const page = await newPreparedPage(browser, { userAgent: DEFAULT_UA });

    const openBoxUrl = `https://www.bestbuy.com/product/${productPath}/sku/${sku}/openbox?condition=${conditionName}`;
    await page.goto(openBoxUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });

    const localResult = await fetchStoresForZip(page, sku, zipCode, condition);
    if (localResult?.error) {
      return json({ sku, zipCode, condition, conditionName, productPath, stores: [], error: localResult.error });
    }

    const allStores = extractAvailableStores(localResult);
    const seen = new Set(allStores.map((s) => s.id));
    const localCount = allStores.length;

    for (const z of NATIONWIDE_ZIPS) {
      if (z === zipCode) continue;
      try {
        const r = await fetchStoresForZip(page, sku, z, condition);
        if (r?.error) continue;
        for (const s of extractAvailableStores(r)) {
          if (seen.has(s.id)) continue;
          seen.add(s.id);
          s.distance = null;
          s.searchedFrom = z;
          allStores.push(s);
        }
      } catch {
        /* swallow per-zip failures */
      }
    }

    return json({
      sku,
      zipCode,
      condition,
      conditionName,
      productPath,
      buttonState: localResult.buttonState?.[0]?.buttonState,
      localStoreCount: localCount,
      stores: allStores,
    });
  } catch (e) {
    return jsonError(e.message || String(e), 500, { stores: [] });
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
