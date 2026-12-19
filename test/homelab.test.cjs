const test = require('node:test');
const assert = require('node:assert/strict');
const { homelabLookup } = require('../lib/homelab-availability');
const options = { sku: '6397846', zipCode: '96801', condition: '0', storeId: '763' };
test('homelab rejects invalid identifiers before executing SSH', async () => {
  await assert.rejects(homelabLookup({ ...options, sku: '6397846;whoami' }, () => assert.fail('must not execute')), /SKU/);
});
test('homelab rejects inventory for a different ZIP or condition', async () => {
  await assert.rejects(homelabLookup(options, async () => ({ stdout: JSON.stringify({ ...options, condition: '2', stores: [] }) })), /mismatched/);
});
test('homelab preserves verified stock and suppresses raw SSH errors', async () => {
  const data = { ...options, stores: [{ id: '763', quantity: 1 }] };
  assert.deepEqual(await homelabLookup(options, async () => ({ stdout: JSON.stringify(data) })), data);
  await assert.rejects(homelabLookup(options, async () => { throw new Error('private transport detail'); }), { message: 'Gauntlet fulfillment request failed; check SSH and the upstream API' });
});
