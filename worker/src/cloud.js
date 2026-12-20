import listing from '../../lib/macbook-listing.js';
import core from '../../lib/store-core.js';
import { fetchCloudStores } from './cloud-stores.js';
const { listMacBooks } = listing;
const { validate, CONDITIONS } = core;
const LIST_KEY = 'cloud:v1:macbooks';
const STATUS_KEY = 'cloud:v1:schedule';
const FRESH_MS = 12 * 60 * 60 * 1000;
const RETENTION_SECONDS = 48 * 60 * 60;
const MAX_CACHE_AGE_MS = 72 * 60 * 60 * 1000;

function cacheAge(timestamp) {
  return Math.max(0, Date.now() - timestamp);
}

function staleRetentionSeconds(timestamp) {
  return Math.min(RETENTION_SECONDS, Math.floor((MAX_CACHE_AGE_MS - cacheAge(timestamp)) / 1000));
}

export async function refreshProducts(env) {
  const result = await listMacBooks(env.BESTBUY_API_KEY);
  const data = { ...result, deals: undefined, products: result.deals, errors: [],
    sources: { bestbuy: { count: result.offerCount, success: true, timestamp: result.generatedAt } } };
  // Keep last known good data longer than its freshness interval.
  await env.DEAL_CACHE.put(LIST_KEY, JSON.stringify(data), { expirationTtl: RETENTION_SECONDS });
  return data;
}
export async function products(env) {
  const cached = await env.DEAL_CACHE.get(LIST_KEY, 'json');
  const age = cached ? cacheAge(cached.generatedAt) : null;
  if (cached && Number.isFinite(age) && age < MAX_CACHE_AGE_MS) return {
    ...cached,
    cached: true,
    stale: Boolean(cached.stale) || age >= FRESH_MS,
  };
  return refreshProducts(env);
}
export async function stores(options, env) {
  validate(options);
  const key = `cloud:v3:stores:${options.sku}:${options.zipCode}:${options.condition}`;
  const cached = await env.DEAL_CACHE.get(key, 'json');
  if (cached) return { ...cached, cached: true };
  const result = await fetchCloudStores(options, env);
  await env.DEAL_CACHE.put(key, JSON.stringify(result), { expirationTtl: result.status === 'error' ? 60 : 300 });
  return result;
}
export async function scheduledRefresh(env) {
  const status = { startedAt: Date.now(), stores: [] };
  try {
    const data = await refreshProducts(env);
    status.offerCount = data.offerCount;
    const configured = Number(env.SCHEDULED_STORE_LIMIT ?? 3);
    const limit = Number.isInteger(configured) ? Math.max(0, Math.min(5, configured)) : 3;
    const zipCode = env.DEFAULT_ZIP || '96813';
    for (const deal of data.products.slice(0, limit)) {
      const condition = Object.keys(CONDITIONS).find(k => deal.condition.toLowerCase().endsWith(CONDITIONS[k]));
      if (condition === undefined) continue;
      const result = await stores({ sku: String(deal.sku), zipCode, condition }, env);
      status.stores.push({ sku: deal.sku, condition, status: result.status, count: result.stores.length });
      if (result.status === 'error') break; // Stop the batch when the origin blocks us.
    }
    status.status = status.stores.some(s => s.status === 'error') ? 'partial' : 'ok';
  } catch (error) {
    status.status = 'error';
    status.error = error.message;
    const cached = await env.DEAL_CACHE.get(LIST_KEY, 'json');
    const retention = cached ? staleRetentionSeconds(cached.generatedAt) : 0;
    if (retention >= 60) {
      await env.DEAL_CACHE.put(LIST_KEY, JSON.stringify({
        ...cached,
        stale: true,
        errors: [{ source: 'bestbuy', error: error.message }],
      }), { expirationTtl: retention });
    }
  }
  status.finishedAt = Date.now();
  await env.DEAL_CACHE.put(STATUS_KEY, JSON.stringify(status), { expirationTtl: 172800 });
  console.log(JSON.stringify({ event: 'scheduled-refresh', ...status }));
  return status;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!['GET', 'HEAD'].includes(request.method)) return Response.json({ error: 'Method not allowed' }, { status: 405 });
    try {
      if (url.pathname === '/health') return Response.json({ ok: true, runtime: 'cloudflare',
        relayConfigured: Boolean(env.RELAY_URL && env.RELAY_SECRET), scheduled: await env.DEAL_CACHE.get(STATUS_KEY, 'json') });
      if (url.pathname === '/api/products' || url.pathname === '/api/macbooks') return Response.json(await products(env));
      if (url.pathname.startsWith('/api/openbox-stores/') || url.pathname === '/api/store-availability') {
        const options = { sku: url.pathname.startsWith('/api/openbox-stores/') ? url.pathname.split('/api/openbox-stores/')[1] : url.searchParams.get('sku'),
          zipCode: url.searchParams.get('zipCode') || url.searchParams.get('zip') || env.DEFAULT_ZIP,
          condition: url.searchParams.get('condition') || '0' };
        try { validate(options); } catch (e) { return Response.json({ error: e.message, stores: [] }, { status: 400 }); }
        const result = await stores(options, env);
        return Response.json(result, { status: result.status === 'error' ? 502 : 200 });
      }
      if (url.pathname.startsWith('/api/')) return Response.json({ error: 'Unknown API endpoint' }, { status: 404 });
      return env.ASSETS.fetch(request);
    } catch {
      return Response.json({ error: 'Upstream service unavailable; please retry shortly.' }, { status: 502 });
    }
  },
  async scheduled(event, env) { await scheduledRefresh(env); }
};
