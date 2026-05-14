// Scheduled Worker that refreshes the products KV cache.
// Set BESTBUY_API_KEY as a secret: `wrangler secret put BESTBUY_API_KEY`.
import { refreshAllDeals } from '../../../functions/_lib/aggregate.js';

export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(refreshAllDeals(env).catch((e) => {
      console.error('refresh failed:', e.message);
    }));
  },

  // Optional manual trigger: GET /?token=<ADMIN_TOKEN>
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/') return new Response('not found', { status: 404 });
    if (!env.ADMIN_TOKEN || url.searchParams.get('token') !== env.ADMIN_TOKEN) {
      return new Response('unauthorized', { status: 401 });
    }
    try {
      const result = await refreshAllDeals(env);
      return Response.json({
        ok: true,
        count: result.deals.length,
        sources: result.sources,
        errors: result.errors,
      });
    } catch (e) {
      return Response.json({ ok: false, error: e.message }, { status: 500 });
    }
  },
};
