#!/usr/bin/env node
// Inspect a local Safari/Chrome HAR without printing credential values.
const fs = require('node:fs');
const input = process.argv[2];
if (!input) { console.error('Usage: node scripts/summarize-availability-har.cjs <capture.har>'); process.exit(1); }
const har = JSON.parse(fs.readFileSync(input, 'utf8'));
const entries = har.log?.entries;
if (!Array.isArray(entries)) throw new Error('Expected a HAR file with log.entries');
// Output only known public inventory fields; never dump raw headers, bodies,
// URLs/query values, cookies, reservation tokens or authentication data.
const fields = new Set(['sku','skuId','condition','conditionId','quantity','zipCode','locationId',
  'showOnShelf','lookupInStoreQuantity','consolidated','onlyBestBuyLocations','pickupTypes',
  'showInStore','showOnlyOnShelf','xboxAllAccess','itemSeqNumber','isTradeIn','isLeased']);
function publicFields(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([k,v]) => fields.has(k) &&
    (v === null || ['string','boolean','number'].includes(typeof v) || (k === 'pickupTypes' && Array.isArray(v)))));
}
const result = [];
for (const entry of entries) {
  let url; try { url = new URL(entry.request.url); } catch { continue; }
  if (!/(^|\.)bestbuy\.com$/i.test(url.hostname) || !/storeAvailability|button.?state/i.test(url.pathname)) continue;
  let body; try { body = JSON.parse(entry.request.postData?.text); } catch {}
  let data; try {
    let text = entry.response.content?.text || '';
    if (entry.response.content?.encoding === 'base64') text = Buffer.from(text,'base64').toString('utf8');
    data = JSON.parse(text);
  } catch {}
  result.push({ endpoint: url.origin + url.pathname, method: entry.request.method, status: entry.response.status,
    queryParameterNames: [...url.searchParams.keys()], requestHeaderNames: (entry.request.headers || []).map(h=>h.name),
    cookieNames: (entry.request.cookies || []).map(c=>c.name), payloadKeys: Object.keys(body || {}),
    payload: publicFields(body), items: Array.isArray(body?.items) ? body.items.map(i=>({keys:Object.keys(i),...publicFields(i)})) : [],
    responseKeys: Object.keys(data || {}), buttonState: (Array.isArray(data?.buttonState) ? data.buttonState : []).map(b=>({skuId:b.skuId,condition:b.condition,state:b.buttonState})),
    nearbyStoreCount: data?.ispu?.locations?.length,
    pickup: (Array.isArray(data?.ispu?.items) ? data.ispu.items : []).map(i=>({sku:i.sku,
      stores:(i.locations || []).filter(l=>Number(l.availability?.availablePickupQuantity)>0).map(l=>({storeId:l.locationId,quantity:l.availability.availablePickupQuantity}))})) });
}
console.log(JSON.stringify({ matchedRequests: result.length, requests: result }, null, 2));
if (!result.length) { console.error('No matching availability requests. Capture while opening pickup/store availability.'); process.exitCode=2; }
