import puppeteer from '@cloudflare/puppeteer';
import core from '../../lib/store-core.js';
import fulfillment from '../../lib/fulfillment-availability.js';
const { ENDPOINT, CONDITIONS, UA, headers, payload, parseResponse, validate, retry } = core;

export async function fetchCloudStores(options, env) {
  validate(options);
  const base = { ...options, conditionName: CONDITIONS[options.condition], checkedAt: Date.now(), stores: [] };
  let directError, fulfillmentError;
  if (env.BESTBUY_API_KEY) {
    try {
      const found = await fulfillment.fetchFulfillment(options, env.BESTBUY_API_KEY);
      return { ...base, ...found, status: found.uncertainStores.length ? 'partial' : found.stores.length ? 'ok' : 'empty', method: 'fulfillment' };
    } catch (error) { fulfillmentError = error.message; }
  }
  try {
    const found = await retry(async () => {
      const r = await fetch(ENDPOINT, { method: 'POST', headers: headers(options.sku),
        body: JSON.stringify(payload(options)), signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`Direct availability HTTP ${r.status}`);
      return parseResponse(await r.json(), options.sku, options.condition);
    }, { retries: 1 });
    return { ...base, ...found, status: found.stores.length ? 'ok' : 'empty', method: 'direct' };
  } catch (e) { directError = e.message; }

  let browser;
  try {
    browser = await puppeteer.launch(env.MYBROWSER);
    const page = await browser.newPage();
    await page.setUserAgent(UA);
    await page.setViewport({ width: 1440, height: 900 });
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });
    await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'webdriver', { get: () => undefined }));
    // Listen before navigation; only accept the requested SKU, ZIP and condition.
    const captured = page.waitForResponse(r => {
      if (!r.url().includes('/storeAvailability') || !r.ok()) return false;
      try {
        const data = JSON.parse(r.request().postData());
        return data.zipCode === options.zipCode && data.items?.some(i => String(i.sku) === options.sku && String(i.condition) === options.condition);
      } catch { return false; }
    }, { timeout: 25000 }).then(r => r.json()).then(d => parseResponse(d, options.sku, options.condition));
    const requested = (async () => {
      await page.goto(`https://www.bestbuy.com/site/${options.sku}.p?skuId=${options.sku}#tab=buyingOptions`, { waitUntil: 'domcontentloaded', timeout: 15000 });
      const data = await page.evaluate(async ({ endpoint, body }) => {
        const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
        if (!r.ok) throw new Error(`Browser availability HTTP ${r.status}`);
        return r.json();
      }, { endpoint: ENDPOINT, body: payload(options) });
      return parseResponse(data, options.sku, options.condition);
    })();
    const found = await Promise.any([captured, requested]);
    return { ...base, ...found, status: found.stores.length ? 'ok' : 'empty', method: 'cloudflare-browser' };
  } catch (e) {
    const browserError = e instanceof AggregateError ? e.errors.map(e => e.message.split('\n')[0]).join('; ') : e.message;
    return { ...base, status: 'error', method: 'cloudflare-browser',
      error: 'Best Buy store availability could not be verified from Cloudflare.', diagnostics: { fulfillment: fulfillmentError, direct: directError, browser: browserError } };
  } finally { if (browser) await browser.close(); }
}
