import { json, jsonError } from '../../_lib/http.js';
import { refreshAllDeals } from '../../_lib/aggregate.js';

// POST /api/admin/refresh
// Header: X-Admin-Token: <ADMIN_TOKEN>
// Triggers an in-process refresh of the products cache. Will likely time out
// the first time on a cold KV; the cron Worker is the production refresher.
export async function onRequestPost({ request, env }) {
  const token = request.headers.get('x-admin-token');
  if (!env.ADMIN_TOKEN || token !== env.ADMIN_TOKEN) {
    return jsonError('Unauthorized', 401);
  }
  try {
    const result = await refreshAllDeals(env);
    return json({
      ok: true,
      count: result.deals.length,
      sources: result.sources,
      errors: result.errors,
    });
  } catch (e) {
    return jsonError(e.message || String(e), 500);
  }
}
