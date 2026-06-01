/**
 * CF Pages Function — proxies all /api/* requests to the API Worker.
 *
 * The [[path]] catch-all matches any path under /api/, e.g.:
 *   /api/products            → Worker /api/products
 *   /api/openbox-stores/123  → Worker /api/openbox-stores/123
 *   /api/stores/123          → Worker /api/stores/123
 */
export async function onRequest(context) {
  const url = new URL(context.request.url);
  const workerUrl =
    context.env.API_WORKER_URL ||
    'https://bestbuy-store-availability.defensebuilders.workers.dev';

  const target = `${workerUrl}${url.pathname}${url.search}`;

  return fetch(target, {
    method: context.request.method,
    headers: context.request.headers,
    body: context.request.method !== 'GET' ? context.request.body : undefined,
  });
}
