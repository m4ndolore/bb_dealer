#!/usr/bin/env node
// Run inside the manual-browser container. Never closes the user's browser.
const { chromium } = require('playwright');
const core = require(process.env.BESTBUY_PROBE_CORE || '../lib/store-core.js');
const [sku = '6565873', zipCode = '96801', condition = '2'] = process.argv.slice(2);
(async () => {
  core.validate({ sku, zipCode, condition });
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const page = browser.contexts().flatMap(c => c.pages()).find(p => {
    try { return new URL(p.url()).origin === 'https://www.bestbuy.com'; }
    catch { return false; }
  });
  if (!page) throw new Error('Open Best Buy in the manual browser first');
  const body = { ...core.payload({ sku, zipCode, condition }), locationId: null,
    lookupInStoreQuantity: false, showInStore: false,
    items: [{ sku, condition, quantity: 1, itemSeqNumber: '1', reservationToken: null,
      selectedServices: [], requiredAccessories: [], isTradeIn: false, isLeased: false }] };
  let request = { endpoint: core.ENDPOINT, body, method: 'POST', headers: {} };
  if (process.env.BESTBUY_GRAPHQL === '1') {
    const endpoint = new URL('https://www.bestbuy.com/gateway/graphql/fulfillment');
    endpoint.searchParams.set('variables', JSON.stringify({ fulfillmentOptionsInput: {
      sku, condition: `OPEN_BOX_${core.CONDITIONS[condition].toUpperCase()}`,
      shipping: { destinationZipCode: zipCode },
      inStorePickup: { storeId: '763', searchNearby: true, showNearbyLocations: true }
    } }));
    request = { endpoint: endpoint.href, method: 'GET', headers: {} };
  }
  const requestAvailability = async ({ endpoint, body, method, headers }) => {
    const response = await fetch(endpoint, { method, credentials: 'include',
      redirect: 'error', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
    return { status: response.status, data: response.ok ? await response.json() : null };
  };
  // CDP attachment can misidentify the main execution context on pages with ads.
  // Select the top frame explicitly instead of relying on page.evaluate().
  const session = await page.context().newCDPSession(page);
  const { frameTree } = await session.send('Page.getFrameTree');
  const { executionContextId } = await session.send('Page.createIsolatedWorld', {
    frameId: frameTree.frame.id, worldName: 'inventory-probe'
  });
  const evaluated = process.env.BESTBUY_DIRECT === '1'
    ? { result: { value: await requestAvailability({ ...request, headers: core.headers(sku) }) } }
    : await session.send('Runtime.evaluate', {
    expression: `(${requestAvailability.toString()})(${JSON.stringify(request)})`,
    contextId: executionContextId, awaitPromise: true, returnByValue: true
  });
  if (evaluated.exceptionDetails) throw new Error('Browser availability evaluation failed');
  const result = evaluated.result.value;
  if (process.env.BESTBUY_PROBE_SCHEMA === '1') {
    const shape = (value, depth = 0) => depth > 5 ? typeof value : Array.isArray(value)
      ? value.slice(0, 1).map(v => shape(v, depth + 1)) : value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([key, val]) => [key, shape(val, depth + 1)])) : typeof value;
    console.log(JSON.stringify({ schema: shape(result.data) }, null, 2));
  }
  if (!process.argv.includes('--json')) console.log('Manual-session availability HTTP', result.status);
  if (result.status !== 200) throw new Error('Availability request failed');
  if (process.env.BESTBUY_GRAPHQL === '1') {
    const f = result.data?.data?.fulfillmentOptions;
    console.log(JSON.stringify({ responseKeys: Object.keys(result.data || {}),
      buttons: f?.buttonStates?.map(({skuId,condition,buttonState})=>({skuId,condition,buttonState})),
      pickup: f?.ispuDetails?.map(({sku,store,ispuAvailability,nearbyLocations})=>({sku,store,ispuAvailability,nearbyLocations})),
      shipping: f?.shippingDetails?.map(({sku,destinationZipCode,shippingAvailability})=>({sku,destinationZipCode,
        availability:shippingAvailability.map(({condition,shippingEligible})=>({condition,shippingEligible}))})) }, null, 2));
    if (!f) throw new Error('GraphQL fulfillment data unavailable');
    return;
  }
  const parsed = core.parseResponse(result.data, sku, condition);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ ...parsed, sku, zipCode, condition, checkedAt: Date.now() }));
    return;
  }
  console.log(JSON.stringify({ sku, zipCode, condition, buttonState: parsed.buttonState,
    stores: parsed.stores.map(({ id, name, quantity }) => ({ id, name, quantity })) }, null, 2));
})().then(() => {
  // End this CDP client without Browser.close, preserving the manual session.
  process.exit(0);
}).catch(error => {
  console.error(error.message.split('\n')[0]);
  process.exit(1);
});
