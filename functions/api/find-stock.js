import { json, jsonError } from '../_lib/http.js';
import {
  withBestBuyPage,
  getStoreAvailability,
  mapConditionCodeToLabel,
} from '../_lib/bestbuyAvailability.js';
import { SEED_ZIPS_80 } from '../../config/seed-zips.js';
import retailStoresJson from '../../config/retail-stores.json';

// Cap the zip sweep aggressively on Cloudflare. Each zip lookup is a browser
// `fetch` round-trip; the function has a 30s wall-clock budget. Local Node
// happily walked all 80 seeds; here we default to 6.
const DEFAULT_MAX_ZIPS = 6;

const retailStoreIndex = new Map(
  (retailStoresJson.stores || []).map((s) => [String(s.id), s]),
);

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    throw new Error('Invalid JSON body');
  }
}

// POST /api/find-stock
// Body: { skus: [...], conditions: [...], seedZips?: [...], maxZips?: 6 }
export async function onRequestPost({ request, env }) {
  if (!env.BROWSER) return jsonError('BROWSER binding missing', 500);

  let body;
  try {
    body = await readJsonBody(request);
  } catch (e) {
    return jsonError(e.message, 400);
  }

  const { skus, conditions, seedZips, maxZips } = body || {};
  if (!Array.isArray(skus) || skus.length === 0) {
    return jsonError('skus[] required', 400);
  }
  const normalizedConditions = (conditions || [])
    .map((c) => String(c).trim().toLowerCase())
    .filter(Boolean);
  if (!normalizedConditions.length) {
    return jsonError('conditions[] required', 400);
  }

  const provided = Array.isArray(seedZips) && seedZips.length ? seedZips : SEED_ZIPS_80;
  const cap = Number.isFinite(Number(maxZips)) ? Number(maxZips) : DEFAULT_MAX_ZIPS;
  const zips = provided.slice(0, Math.max(1, Math.min(cap, 12)));

  const startedAt = Date.now();
  let allHits = [];

  try {
    await withBestBuyPage(env, async (page) => {
      for (const zip of zips) {
        try {
          const { hits } = await getStoreAvailability(page, {
            zipCode: zip,
            skus,
            conditions: normalizedConditions,
          });
          for (const h of hits) allHits.push({ ...h, searchedZip: zip });
        } catch (e) {
          // Per-zip failures are tolerated; partial results still useful.
        }
      }
    });
  } catch (e) {
    return jsonError(e.message || String(e), 500);
  }

  const apiKey = env.BESTBUY_API_KEY;

  // Variant lookup pass (pure fetch). Skipped if no API key.
  if (apiKey) {
    const found = new Set(allHits.map((h) => String(h.sku)));
    const missing = skus.filter((s) => !found.has(String(s)));
    if (missing.length > 0) {
      const variantMap = new Map();
      await Promise.all(
        missing.map(async (sku) => {
          try {
            const r = await fetch(
              `https://api.bestbuy.com/v1/products/${encodeURIComponent(String(sku))}.json?format=json&show=sku,productVariations.sku&apiKey=${encodeURIComponent(apiKey)}`,
            );
            if (!r.ok) return;
            const p = await r.json();
            for (const v of (p.productVariations?.sku || []).map(String)) {
              if (!variantMap.has(v)) variantMap.set(v, String(sku));
            }
          } catch { /* ignore */ }
        }),
      );

      const variantSkus = [...variantMap.keys()].filter((v) => !skus.includes(v));
      if (variantSkus.length) {
        try {
          await withBestBuyPage(env, async (page) => {
            for (const zip of zips) {
              try {
                const { hits } = await getStoreAvailability(page, {
                  zipCode: zip,
                  skus: variantSkus,
                  conditions: normalizedConditions,
                });
                for (const h of hits) {
                  allHits.push({
                    ...h,
                    searchedZip: zip,
                    originalSku: variantMap.get(String(h.sku)) || null,
                    variantSku: String(h.sku),
                  });
                }
              } catch { /* ignore */ }
            }
          });
        } catch { /* ignore */ }
      }
    }
  }

  // Dedupe
  const seen = new Set();
  const deduped = [];
  for (const h of allHits) {
    const k = `${h.sku}|${h.conditionCode}|${h.storeId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    deduped.push(h);
  }

  // Open-box buying-options pass (pure fetch).
  const openBoxBySku = new Map();
  if (apiKey) {
    const uniqueSkus = [...new Set(deduped.map((h) => String(h.sku)))];
    await Promise.all(
      uniqueSkus.map(async (sku) => {
        try {
          const r = await fetch(
            `https://api.bestbuy.com/beta/products/${encodeURIComponent(sku)}/openBox?apiKey=${encodeURIComponent(apiKey)}`,
          );
          if (!r.ok) return;
          const data = await r.json();
          const offers = (data.results || []).flatMap((x) =>
            (x.offers || []).map((o) => ({
              condition: o.condition,
              current: o.prices?.current,
              regular: o.prices?.regular,
            })),
          );
          openBoxBySku.set(sku, offers);
        } catch { /* ignore */ }
      }),
    );
  }

  const payloadHits = deduped.map((hit) => {
    const offers = openBoxBySku.get(String(hit.sku)) || [];
    return {
      sku: String(hit.sku),
      originalSku: hit.originalSku || String(hit.sku),
      variantSku: hit.variantSku || String(hit.sku),
      conditionCode: String(hit.conditionCode),
      condition: mapConditionCodeToLabel(hit.conditionCode),
      storeId: String(hit.storeId),
      qty: hit.qty,
      fulfillmentType: hit.fulfillmentType,
      minDate: hit.minDate,
      maxDate: hit.maxDate,
      minPickupMinutes: hit.minPickupMinutes,
      maxPickupTime: hit.maxPickupTime,
      displayDateType: hit.displayDateType,
      searchedZip: hit.searchedZip,
      store: retailStoreIndex.get(String(hit.storeId)) || null,
      shipEligibleOpenBox: offers.length > 0,
      openBoxOffers: offers,
    };
  });

  return json({
    skus,
    conditions: normalizedConditions,
    seedZips: zips,
    hits: payloadHits,
    timing: {
      durationMs: Date.now() - startedAt,
      zipsScanned: zips.length,
      hitCount: payloadHits.length,
    },
  });
}
