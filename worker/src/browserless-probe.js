// Experimental one-shot probe. Not connected to public routes or cron jobs.
import core from '../../lib/store-core.js';

export const probeCode = `export default async ({ page, context }) => {
  await page.setViewport({ width: 1440, height: 900 });
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });
  try {
    await page.goto(context.productUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  } catch {}
  if (new URL(page.url()).hostname !== 'www.bestbuy.com') {
    return { data: { error: 'Product navigation failed' }, type: 'application/json' };
  }
  await new Promise(resolve => setTimeout(resolve, 8000));
  const result = await page.evaluate(async ({ endpoint, body }) => {
    const response = await fetch(endpoint, {
      method: 'POST', credentials: 'include', redirect: 'error',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) return { httpStatus: response.status };
    return { httpStatus: response.status, availability: await response.json() };
  }, context);
  return { data: result, type: 'application/json' };
};`;

export async function probeBrowserless(options, token, request = fetch) {
  core.validate(options);
  if (!token) throw new Error('BROWSERLESS_TOKEN is missing; no remote session started');
  const url = new URL('https://production-sfo.browserless.io/function');
  url.search = new URLSearchParams({ token, proxy: 'residential', proxyCountry: 'us',
    proxySticky: 'true', timeout: '60000' }).toString();
  // Match the successful Safari request without copying HAR cookies or account data.
  const body = { ...core.payload(options), locationId: null,
    lookupInStoreQuantity: false, showInStore: false,
    items: [{ sku: String(options.sku), condition: String(options.condition), quantity: 1,
      itemSeqNumber: '1', reservationToken: null, selectedServices: [],
      requiredAccessories: [], isTradeIn: false, isLeased: false }] };
  let response;
  try {
    response = await request(url, { method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(65000),
      body: JSON.stringify({ code: probeCode, context: { endpoint: core.ENDPOINT, body,
        productUrl: `https://www.bestbuy.com/site/${options.sku}.p?skuId=${options.sku}#tab=buyingOptions` } }) });
  } catch {
    // Provider transport exceptions can include the token-bearing URL.
    throw new Error('Managed browser request failed or timed out');
  }
  if (!response.ok) throw new Error(`Managed browser HTTP ${response.status}`);
  let result;
  try { result = await response.json(); }
  catch { throw new Error('Managed browser returned invalid JSON'); }
  // Support JSON data returned directly and the documented data/type envelope.
  result = result.data ?? result;
  if (result.httpStatus !== 200) throw new Error('Managed browser did not obtain a successful availability response');
  return core.parseResponse(result.availability, options.sku, options.condition);
}
