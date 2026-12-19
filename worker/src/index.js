/**
 * Unified API Worker — routes requests to handler functions.
 *
 * Endpoints:
 *   GET  /health                     → health check
 *   GET  /api/products               → fetch all deals (cached)
 *   GET  /api/openbox-stores/:sku    → open-box store availability
 *   GET  /api/stores/:sku            → regular store inventory
 *   GET  /api/store-availability     → legacy compat (same as openbox-stores)
 */

import { handleProducts, handleStores } from './api.js';
import { handleOpenBoxStores } from './openbox-stores.js';

// ---------------------------------------------------------------------------
// CORS helpers
// ---------------------------------------------------------------------------

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function withCors(response) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// ---------------------------------------------------------------------------
// Worker entry point
// ---------------------------------------------------------------------------

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    let response;

    if (url.pathname === '/health') {
      response = Response.json({ ok: true, ts: Date.now() });
    } else if (url.pathname === '/api/products') {
      response = await handleProducts(url, env);
    } else if (url.pathname.startsWith('/api/openbox-stores/')) {
      response = await handleOpenBoxStores(url, env);
    } else if (url.pathname.startsWith('/api/stores/')) {
      response = await handleStores(url, env);
    } else if (url.pathname === '/api/store-availability') {
      response = await handleOpenBoxStores(url, env);
    } else {
      response = new Response('Not found', { status: 404 });
    }

    return withCors(response);
  },

  // Cron trigger — refresh product caches every 12 hours
  async scheduled(event, env, ctx) {
    console.log('Cron: warming product caches...');

    const jobs = [
      { name: 'bestbuy', fn: async () => {
        const { fetchDealsResult } = await import('./bestbuy.js');
        return fetchDealsResult(env.BESTBUY_API_KEY, env, { forceRefresh: true });
      }},
      { name: 'microcenter', fn: async () => {
        const { fetchDeals } = await import('./microcenter.js');
        return fetchDeals(env);
      }},
      { name: 'aafes', fn: async () => {
        const { fetchDeals } = await import('./aafes.js');
        return fetchDeals(env);
      }},
    ];

    for (const job of jobs) {
      try {
        const result = await job.fn();
        const deals = Array.isArray(result) ? result : result.deals;
        console.log(`Cron: ${job.name} cached ${deals.length} deals`);
        if (result.upstreamError) {
          console.error(`Cron: ${job.name} served stale cache - ${result.upstreamError}`);
        }
      } catch (e) {
        console.log(`Cron: ${job.name} error - ${e.message}`);
      }
    }
  },
};
