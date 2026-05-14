import { json, jsonError } from '../_lib/http.js';
import { readAggregatedDeals, refreshAllDeals } from '../_lib/aggregate.js';

// GET /api/products
// Returns the cached deal list. The cron Worker is responsible for refreshing
// it. If no cache exists yet (cold KV) we attempt a synchronous refresh, but
// for production deployments the cron should run first.
export async function onRequestGet({ env, waitUntil }) {
  try {
    const { cached, meta } = await readAggregatedDeals(env);

    if (cached?.deals?.length) {
      return json({
        products: cached.deals,
        sources: meta?.sources || {},
        errors: meta?.errors || [],
        cachedAt: cached.timestamp,
        ageSeconds: Math.round(cached.age / 1000),
        stale: cached.expired,
      });
    }

    if (!env.BESTBUY_API_KEY) {
      return jsonError(
        'Products cache is empty and BESTBUY_API_KEY is not configured. Run the refresh cron worker once before using the app.',
        503,
      );
    }

    const result = await refreshAllDeals(env);
    return json({
      products: result.deals,
      sources: result.sources,
      errors: result.errors,
      cachedAt: Date.now(),
      ageSeconds: 0,
      stale: false,
      coldStart: true,
    });
  } catch (e) {
    return jsonError(e.message || String(e), 500);
  }
}
