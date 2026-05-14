import { fetchBestBuyDeals } from './bestbuy.js';
import { writeCache, readCache } from './kvCache.js';

// Aggregator that runs in the cron Worker. Cloudflare Pages Functions are
// capped at ~30s wall-clock; the Best Buy crawl alone takes 1-3 minutes.
// Heavy adapters (Micro Center / AAFES) are intentionally not invoked here:
// they require Playwright-style browser scraping that would burn through the
// Browser Rendering budget. Run those out-of-band against KV if you need them.
export async function refreshAllDeals(env) {
  const apiKey = env.BESTBUY_API_KEY;
  if (!apiKey) throw new Error('BESTBUY_API_KEY not configured');

  const result = { deals: [], sources: {}, errors: [] };

  const startedAt = Date.now();
  try {
    const deals = await fetchBestBuyDeals(apiKey);
    result.deals.push(...deals);
    result.sources.bestbuy = { count: deals.length, duration: Date.now() - startedAt, success: true };
  } catch (e) {
    result.errors.push({ source: 'bestbuy', error: e.message });
    result.sources.bestbuy = { count: 0, error: e.message, success: false };
  }

  result.deals.sort((a, b) => b.discount - a.discount);

  await writeCache(env.DEALS_CACHE, 'all', result.deals, { ttlMs: 6 * 60 * 60 * 1000 });
  await env.DEALS_CACHE?.put(
    'cache:all:meta',
    JSON.stringify({ timestamp: Date.now(), sources: result.sources, errors: result.errors }),
    { expirationTtl: 60 * 60 * 24 },
  );

  return result;
}

export async function readAggregatedDeals(env) {
  const cached = await readCache(env.DEALS_CACHE, 'all');
  const meta = await env.DEALS_CACHE?.get('cache:all:meta', 'json');
  return { cached, meta };
}
