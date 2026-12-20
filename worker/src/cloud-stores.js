import core from '../../lib/store-core.js';
import fulfillment from '../../lib/fulfillment-availability.js';
const { CONDITIONS, validate, retry } = core;

// Best Buy blocks www.bestbuy.com from Cloudflare IPs, so the stock request runs
// on the homelab relay (relay/server.js). The nearest store comes from
// api.bestbuy.com, which Cloudflare can reach.
export async function fetchCloudStores(options, env) {
  validate(options);
  const base = { ...options, conditionName: CONDITIONS[options.condition], checkedAt: Date.now(),
    stores: [], uncertainStores: [], method: 'relay' };
  if (!env.RELAY_URL || !env.RELAY_SECRET) {
    return { ...base, status: 'error', error: 'Store availability relay is not configured.' };
  }
  try {
    const storeId = await retry(() => fulfillment.nearestStore(options.zipCode, env.BESTBUY_API_KEY), { retries: 1 });
    const url = new URL('/fulfillment', env.RELAY_URL);
    url.search = new URLSearchParams({ sku: options.sku, zipCode: options.zipCode, condition: options.condition,
      ...(storeId ? { storeId: String(storeId) } : {}) }).toString();
    const response = await fetch(url, { headers: { 'x-relay-secret': env.RELAY_SECRET },
      redirect: 'manual', signal: AbortSignal.timeout(25000) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Relay HTTP ${response.status}${body.error ? `: ${body.error}` : ''}`);
    if (!Array.isArray(body.stores) || !Array.isArray(body.uncertainStores) || body.shipping?.zipCode !== options.zipCode) {
      throw new Error('Relay returned an unrecognized response');
    }
    const status = body.stores.length ? 'ok' : body.uncertainStores.length ? 'partial' : 'empty';
    return { ...base, ...body, status, method: 'relay' };
  } catch (error) {
    return { ...base, status: 'error', error: 'Store availability could not be verified. Try again shortly.',
      diagnostics: { relay: error.message } };
  }
}
