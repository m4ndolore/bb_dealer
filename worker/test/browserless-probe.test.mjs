import test from 'node:test';
import assert from 'node:assert/strict';
import { probeBrowserless } from '../src/browserless-probe.js';
const options = { sku: '6565873', zipCode: '96801', condition: '2' };

test('missing credentials never start a paid session', async () => {
  await assert.rejects(probeBrowserless(options, '', () => assert.fail('unexpected network')), /TOKEN is missing/);
});
test('provider transport errors cannot disclose token URLs', async () => {
  await assert.rejects(probeBrowserless(options, 'secret-test-token', async url => {
    throw new Error(String(url));
  }), { message: 'Managed browser request failed or timed out' });
});
test('unverified HTTP 200 is rejected through provider transport', async () => {
  await assert.rejects(probeBrowserless(options, 'test', async (url, init) => {
    assert.equal(url.searchParams.get('proxySticky'), 'true');
    assert.equal(init.redirect, 'error');
    const { context } = JSON.parse(init.body);
    assert.equal(context.body.items[0].condition, '2');
    assert.equal(context.body.items[0].reservationToken, null);
    return Response.json({ httpStatus: 200, availability: {
      ispu: { items: [{ sku: options.sku, locations: [] }], locations: [] },
      buttonState: [{ skuId: options.sku, condition: null }]
    } });
  }), /availability is unverified/);
});
test('verified inventory is parsed through documented provider envelope', async () => {
  const result = await probeBrowserless(options, 'test', async () => Response.json({ data: {
    httpStatus: 200, availability: {
      ispu: { items: [{ sku: options.sku, locations: [{ locationId: '852', availability: { availablePickupQuantity: 1 } }] }],
        locations: [{ id: '852', name: 'Aiea' }] },
      buttonState: [{ skuId: options.sku, condition: '2', buttonState: 'ADD_TO_CART' }]
    }
  }, type: 'application/json' }));
  assert.equal(result.stores[0].name, 'Aiea');
  assert.equal(result.stores[0].quantity, 1);
});
