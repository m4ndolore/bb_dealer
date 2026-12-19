const { ENDPOINT, CONDITIONS, UA, sleep, validate, payload, headers, parseResponse, retry } = require('./store-core');
const METROS = ['10001','30301','33101','60601','75201','77001','64106','55401','80201','85001','90001','94102','98101','96813'];
async function direct(options) {
  const apiKey = options.apiKey || process.env.BESTBUY_API_KEY;
  if (apiKey) {
    try { return { ...await require('./fulfillment-availability').fetchFulfillment(options, apiKey), source: 'fulfillment' }; }
    catch (error) { options.log?.(`Fulfillment lookup failed: ${error.message}; trying legacy availability`); }
  }
  return retry(async () => {
    const response = await fetch(ENDPOINT, { method: 'POST', headers: headers(options.sku),
      body: JSON.stringify(payload(options)), signal: AbortSignal.timeout(options.timeoutMs || 15000) });
    if (!response.ok) {
      const error = new Error(`storeAvailability HTTP ${response.status}`);
      error.permanent = response.status >= 400 && ![403,408,429].includes(response.status) && response.status < 500;
      throw error;
    }
    let data;
    try { data = await response.json(); } catch { throw new Error('Best Buy returned non-JSON availability data'); }
    return parseResponse(data, options.sku, options.condition);
  }, options);
}
async function browserLookup(options) {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ headless: options.headless ?? false,
    args: ['--disable-http2', '--disable-blink-features=AutomationControlled'] });
  try {
    const context = await browser.newContext({ userAgent: UA, viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    await context.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => undefined }));
    const page = await context.newPage();
    const timeout = options.browserTimeoutMs || 60000;
    // Register before navigation. Match the exact SKU AND condition so a
    // product page's new-item request cannot masquerade as open-box stock.
    const captured = page.waitForResponse(r => {
      if (!r.url().includes('/storeAvailability') || !r.ok()) return false;
      try { return r.request().postDataJSON()?.zipCode === options.zipCode && r.request().postDataJSON()?.items?.some(i => String(i.sku) === options.sku && String(i.condition) === options.condition); }
      catch { return false; }
    }, { timeout }).then(r => r.json()).then(d => parseResponse(d, options.sku, options.condition));
    const url = options.productPath
      ? `https://www.bestbuy.com/product/${options.productPath}/sku/${options.sku}/openbox?condition=${CONDITIONS[options.condition]}`
      : `https://www.bestbuy.com/site/${options.sku}.p?skuId=${options.sku}#tab=buyingOptions`;
    const requested = (async () => {
      await page.goto(url, { waitUntil: 'commit', timeout });
      const data = await page.evaluate(async ({ endpoint, body, timeout }) => {
        const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
        if (!r.ok) throw new Error(`storeAvailability HTTP ${r.status}`);
        return r.json();
      }, { endpoint: ENDPOINT, body: payload(options), timeout: options.timeoutMs || 15000 });
      return parseResponse(data, options.sku, options.condition);
    })();
    try { return await Promise.any([captured, requested]); }
    catch (e) { throw new Error(`Browser lookup failed: ${e.errors.map(e => e.message.split('\n')[0]).join('; ')}`); }
  } finally { await browser.close(); }
}
async function lookupStores(input) {
  const options = { condition: '0', retries: 2, mode: 'auto', log: () => {}, ...input };
  options.sku = String(options.sku); options.condition = String(options.condition);
  validate(options);
  const result = { sku: options.sku, zipCode: options.zipCode, condition: options.condition,
    conditionName: CONDITIONS[options.condition], productPath: options.productPath || null,
    stores: [], localStoreCount: 0, searchedZips: [], errors: [], status: 'ok' };
  const seen = new Set();
  for (const zipCode of [...new Set([options.zipCode, ...(options.nationwide ? METROS : [])])]) {
    const query = { ...options, zipCode };
    try {
      let found;
      if (options.mode === 'homelab') {
        found = await require('./homelab-availability').homelabLookup(query);
        result.method = 'homelab';
      } else if (options.mode !== 'browser') {
        try { found = await direct(query); result.method = 'direct'; }
        catch (e) { if (options.mode === 'direct') throw e; options.log(`Direct lookup failed: ${e.message}; trying Chromium`); }
      }
      if (!found) {
        found = await retry(() => browserLookup(query), { ...options, retries: Math.min(options.retries, 1) });
        result.method = 'browser';
      }
      result.searchedZips.push(zipCode);
      if (zipCode === options.zipCode) {
        result.localStoreCount = found.stores.length; result.buttonState = found.buttonState;
        result.shipping = found.shipping; result.uncertainStores = found.uncertainStores;
        if (found.source) result.method = found.source;
      }
      for (const store of found.stores) {
        if (seen.has(String(store.id))) continue;
        seen.add(String(store.id));
        result.stores.push({ ...store, distance: zipCode === options.zipCode ? store.distance : null, searchedFrom: zipCode });
      }
      options.log(`${zipCode}: ${found.stores.length} stores with stock`);
    } catch (e) {
      result.errors.push({ zipCode, error: e.message });
      // Do not repeat a broken session across every metro.
      if (!result.searchedZips.length) break;
    }
    if (options.nationwide) await sleep(300);
  }
  result.status = result.errors.length ? (result.searchedZips.length ? 'partial' : 'error') : result.uncertainStores?.length ? 'partial' : result.stores.length ? 'ok' : 'empty';
  if (result.status === 'error') result.error = result.errors[0].error;
  if (result.status === 'empty') result.message = 'No stores found for this condition in the searched ZIPs.';
  return result;
}
module.exports = { lookupStores, parseResponse, payload, headers, validate, retry, CONDITIONS };
