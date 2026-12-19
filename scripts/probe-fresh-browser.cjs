#!/usr/bin/env node
// Fresh temporary Chromium profile; never opens or modifies a user's profile.
const fs = require('node:fs');
const { chromium } = require('playwright');
const { ENDPOINT, parseResponse } = require('../lib/store-core');
(async () => {
  const har = JSON.parse(fs.readFileSync('cache/bestbuy-safari.har', 'utf8'));
  const captured = har.log.entries.find(e => e.request.url === ENDPOINT);
  const body = JSON.parse(captured.request.postData.text);
  const sku = body.items[0].sku, condition = body.items[0].condition;
  const document = har.log.entries.find(e => {
    const u = new URL(e.request.url);
    return u.hostname === 'www.bestbuy.com' && u.pathname.includes(`/sku/${sku}/openbox`);
  });
  const target = document?.request.url || `https://www.bestbuy.com/site/${sku}.p?skuId=${sku}`;
  const browser = await chromium.launch({ headless: false, timeout: 15000 });
  let timer;
  try {
    const work = async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
      const page = await context.newPage();
      console.log('Temporary Chromium opened; no existing profile or Safari cookies used.');
      try { await page.goto(target, { waitUntil: 'commit', timeout: 30000 }); }
      catch (e) { console.log('Navigation:',e.message.split('\n')[0]); }
      // Let the page establish its own session, if it loaded.
      if (page.url() !== 'about:blank') await page.waitForTimeout(8000);
      const r = await context.request.post(ENDPOINT, { data: body, timeout: 20000 });
      console.log('Fresh browser availability HTTP', r.status());
      if (!r.ok()) return;
      const result = parseResponse(await r.json(), sku, condition);
      console.log(JSON.stringify({ sku, condition, buttonState: result.buttonState, stores: result.stores.map(s=>({id:s.id,name:s.name,quantity:s.quantity})) }));
    };
    await Promise.race([work(), new Promise((_,reject) => {timer=setTimeout(()=>reject(new Error('Fresh browser diagnostic exceeded 65 seconds')),65000)})]);
  } finally {
    clearTimeout(timer);
    await browser.close();
    console.log('Temporary Chromium closed.');
  }
})().catch(e=>{console.error(e.message.split('\n')[0]);process.exitCode=1});
