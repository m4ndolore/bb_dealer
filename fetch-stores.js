#!/usr/bin/env node
const { lookupStores } = require('./lib/store-availability');
const { parseArgs } = require('node:util');
require('dotenv').config({ path: [require('node:path').join(__dirname, '.env.local'), require('node:path').join(__dirname, '.env')], quiet: true });
async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    zip: { type: 'string' }, condition: { type: 'string' }, nationwide: { type: 'boolean' },
    mode: { type: 'string', default: 'auto' }, retries: { type: 'string', default: '2' },
    headless: { type: 'boolean' }, help: { type: 'boolean' }
  } });
  if (values.help) {
    console.log('Usage: node fetch-stores.js <sku> [zip] [condition] [productPath] [--zip 96813] [--condition 0] [--nationwide] [--mode auto|direct|browser|homelab] [--retries 2] [--headless]');
    return;
  }
  if (!['auto','direct','browser','homelab'].includes(values.mode)) throw new Error('Mode must be auto, direct, browser, or homelab');
  const retries = Number(values.retries);
  if (!Number.isInteger(retries) || retries < 0 || retries > 5) throw new Error('Retries must be an integer from 0 to 5');
  const result = await lookupStores({ sku: positionals[0], zipCode: values.zip || positionals[1],
    condition: values.condition || positionals[2] || '0', productPath: positionals[3],
    nationwide: values.nationwide, mode: values.mode, retries,
    headless: values.headless ?? process.env.HEADLESS === 'true', log: console.error });
  console.log(JSON.stringify(result));
  if (result.status === 'error') process.exitCode = 1;
}
if (require.main === module) main().catch(e => { console.log(JSON.stringify({ status: 'error', error: e.message, stores: [] })); process.exitCode = 1; });
