#!/usr/bin/env node
const path = require('node:path');
require('dotenv').config({ path: [path.join(__dirname, '../.env.local'),path.join(__dirname, '../.env')], quiet: true });
const { parseArgs } = require('node:util');
const { listMacBooks } = require('../lib/macbook-listing');
const { lookupStores, CONDITIONS } = require('../lib/store-availability');
(async () => {
  const { values } = parseArgs({ options: { zip: { type:'string', default:'96813' }, limit: { type:'string', default:'5' },
    'list-only': { type:'boolean' }, nationwide: { type:'boolean' }, json: { type:'boolean' },
    mode: { type:'string', default:'auto' }, retries: { type:'string', default:'2' } } });
  if (!/^\d{5}$/.test(values.zip)) throw new Error('ZIP must contain 5 digits');
  const limit = Number(values.limit), retries = Number(values.retries);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Limit must be 1–100');
  if (!Number.isInteger(retries) || retries < 0 || retries > 5) throw new Error('Retries must be 0–5');
  if (!['auto','direct','browser','homelab'].includes(values.mode)) throw new Error('Invalid mode');
  const data = await listMacBooks(process.env.BESTBUY_API_KEY, console.error);
  console.error(`Laptop products: ${data.laptopCount}; M-series MacBooks: ${data.macBookCount}; open-box offers: ${data.offerCount}`);
  const rows = [];
  let lookupBlocked = false;
  for (const deal of data.deals.slice(0,limit)) {
    let store = 'Not checked';
    if (!values['list-only'] && !lookupBlocked) {
      const condition = Object.keys(CONDITIONS).find(k => deal.condition.toLowerCase().endsWith(CONDITIONS[k]));
      if (condition === undefined) store = 'Unsupported condition';
      else {
        const result = await lookupStores({ sku:deal.sku, zipCode:values.zip, condition, nationwide:values.nationwide, mode:values.mode, retries, log:console.error });
        store = result.error ? `Unverified: ${result.error}` : result.stores.map(s => `${s.name} (${s.city || ''}, ${s.state || ''})`).join('; ') || 'No stores found';
        if (result.shipping) store += result.shipping.available ? '; shipping available' : '; shipping unavailable';
        if (result.status === 'partial') store += ' [partial search]';
        if (result.error) { lookupBlocked = true; process.exitCode = 1; }
      }
    } else if (lookupBlocked) store = 'Not checked — prior lookup failed';
    rows.push({ sku:deal.sku, product:deal.name, condition:deal.condition, price:deal.currentPrice, percentOff:deal.discount, savings:Math.round(deal.savings*100)/100, store });
  }
  if (values.json) console.log(JSON.stringify({ ...data, deals:undefined, zipCode:values.zip, summary:rows }, null, 2));
  else console.table(rows);
})().catch(e => { console.error(e.message.replace(/apiKey=[^&\s]+/gi,'apiKey=[REDACTED]')); process.exitCode = 1; });
