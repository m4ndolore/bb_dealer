#!/usr/bin/env node
// Parse embedded JSON as data, never execute JavaScript from a captured page.
const fs = require('node:fs');
function parseArgument(script, marker) {
  const index = script.indexOf(marker);
  if (index < 0) return null;
  const text = script.slice(index + marker.length).trim();
  let depth = 0, quoted = false, escaped = false, end = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') quoted = false; continue; }
    if (ch === '"') quoted = true;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') { if (--depth === 0) { end = i + 1; break; } }
  }
  if (end < 0) return null;
  // Apollo emits bare undefined values; replace those, never quoted strings.
  return JSON.parse(text.slice(0, end).replace(/"(?:\\.|[^"\\])*"|\bundefined\b/g, token => token === 'undefined' ? 'null' : token));
}
function summarize(har) {
  const results = [];
  for (const entry of har.log?.entries || []) {
    const url = new URL(entry.request.url);
    if (url.hostname !== 'www.bestbuy.com' || !['/cart'].includes(url.pathname) && !/\/sku\/\d+\/openbox$/.test(url.pathname)) continue;
    const content = entry.response.content || {};
    if (content.mimeType !== 'text/html') continue;
    const html = content.encoding === 'base64' ? Buffer.from(content.text || '', 'base64').toString('utf8') : content.text || '';
    for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      const script = match[1];
      if (script.includes('var cartOrderInit =')) {
        const cart = parseArgument(script, 'var cartOrderInit =');
        for (const line of cart?.lineItems || []) {
          const item = line.item || {};
          results.push({ type: 'cart-selection', sku: item.skuId, condition: line.openBox?.condition?.shortDescription,
            fulfillmentType: item.fulfillmentType,
            stores: (item.fulfillments || []).filter(f => f.store).map(f => ({ id: f.store.storeId, name: f.store.storeName, zip: f.store.storeZipCode })) });
        }
      }
      if (!script.startsWith('(window[Symbol.for("ApolloSSRDataTransport")]')) continue;
      const transport = parseArgument(script, '.push(');
      for (const event of transport?.events || []) {
        const v = event.options?.variables;
        if (v?.fulfillmentInput && v.openBoxCondition != null) {
          const input = v.fulfillmentInput;
          results.push({ type: 'fulfillment-query', sku: v.skuId, openBoxCondition: v.openBoxCondition,
            inputKeys: Object.keys(input), shippingZip: input.shipping?.destinationZipCode,
            pickupStoreId: input.inStorePickup?.storeId, searchNearby: input.inStorePickup?.searchNearby,
            showNearbyLocations: input.inStorePickup?.showNearbyLocations });
        }
        const options = event.value?.data?.productBySkuId?.fulfillmentOptions;
        if (!options) continue;
        results.push({ type: 'fulfillment-result',
          buttons: (options.buttonStates || []).map(b => ({ condition: b.condition, state: b.buttonState })),
          shipping: (options.shippingDetails || []).map(s => ({ sku: s.sku, eligible: s.shippingAvailability?.some(a => a.shippingEligible === true) })),
          pickup: (options.ispuDetails || []).map(s => ({ sku: s.sku, storeId: s.store?.storeId,
            availability: (s.ispuAvailability || []).map(a => ({ condition: a.condition, pickupEligible: a.pickupEligible, inStock: a.instoreInventoryAvailable, quantity: a.quantity })),
            nearbyLocationsIncluded: Array.isArray(s.nearbyLocations) })) });
      }
    }
  }
  return results;
}
if (require.main === module) {
  if (!process.argv[2]) { console.error('Usage: node scripts/inspect-safari-fulfillment.cjs <file.har>'); process.exit(1); }
  console.log(JSON.stringify(summarize(JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))), null, 2));
}
module.exports = { parseArgument, summarize };
