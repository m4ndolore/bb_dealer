#!/usr/bin/env node
// Standalone temporary-container probe; no personal profile, HAR or secrets.
const { chromium } = require('playwright');
const { ENDPOINT, payload, parseResponse, validate } = require(process.env.BESTBUY_PROBE_CORE || '../lib/store-core.js');
const [sku = '6565873', zipCode = '96801', condition = '2'] = process.argv.slice(2);
(async () => {
  const options = { sku, zipCode, condition };
  validate(options);
  const body = { ...payload(options), locationId: null, lookupInStoreQuantity: false,
    showInStore: false, items: [{ sku, condition, quantity: 1, itemSeqNumber: '1',
      reservationToken: null, selectedServices: [], requiredAccessories: [],
      isTradeIn: false, isLeased: false }] };
  const browser = await chromium.launch({ headless: false,
    args: process.env.BESTBUY_DISABLE_HTTP2 === '1' ? ['--disable-http2'] : [] });
  try {
    const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    console.log('Fresh headed Chromium running in temporary homelab container.');
    try {
      await page.goto(`https://www.bestbuy.com/site/${sku}.p?skuId=${sku}#tab=buyingOptions`,
        { waitUntil: 'domcontentloaded', timeout: 30000 });
      console.log('Product navigation completed.');
    } catch (error) { console.log('Product navigation:', error.message.split('\n')[0]); }
    await page.waitForTimeout(8000);
    const response = await context.request.post(ENDPOINT, { data: body, timeout: 20000 });
    console.log('Availability HTTP', response.status());
    if (!response.ok()) throw new Error('Availability request failed');
    const result = parseResponse(await response.json(), sku, condition);
    console.log(JSON.stringify({ sku, zipCode, condition, buttonState: result.buttonState,
      stores: result.stores.map(({ id, name, quantity }) => ({ id, name, quantity })) }));
  } finally {
    await browser.close();
    console.log('Temporary Chromium closed.');
  }
})().catch(e => { console.error(e.message.split('\n')[0]); process.exitCode = 1; });
