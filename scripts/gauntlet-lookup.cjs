// Install beside fulfillment-availability.js and store-core.js on Gauntlet.
const { fetchFulfillment } = require('./fulfillment-availability');
const [sku, zipCode, condition, anchor] = process.argv.slice(2);
if (!/^\d+$/.test(anchor || '')) {
  console.error('A numeric pickup anchor store is required');
  process.exit(1);
}
fetchFulfillment({ sku, zipCode, condition, storeId: anchor })
  .then(result => console.log(JSON.stringify({ sku, zipCode, condition, checkedAt: Date.now(), ...result })))
  .catch(error => { console.error(error.message); process.exitCode = 1; });
