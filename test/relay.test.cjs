const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createRelay } = require('../relay/server');
const secret = 'x'.repeat(32);

async function withRelay(lookup, fn) {
  const server = http.createServer(createRelay({ secret, lookup }));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { server.close(); }
}
const query = '/fulfillment?sku=6509660&zipCode=10001&condition=0&storeId=482';

test('relay refuses requests without the shared secret', async () => {
  let calls = 0;
  await withRelay(async () => { calls++; }, async base => {
    assert.equal((await fetch(base + query)).status, 401);
    assert.equal((await fetch(base + query, { headers: { 'x-relay-secret': 'wrong' } })).status, 401);
  });
  assert.equal(calls, 0);
});

test('relay validates identifiers before any upstream request', async () => {
  let calls = 0;
  await withRelay(async () => { calls++; }, async base => {
    for (const q of ['sku=abc&zipCode=10001&condition=0', 'sku=6509660&zipCode=1&condition=0',
      'sku=6509660&zipCode=10001&condition=9', 'sku=6509660&zipCode=10001&condition=0&storeId=1;rm']) {
      assert.equal((await fetch(`${base}/fulfillment?${q}`, { headers: { 'x-relay-secret': secret } })).status, 400, q);
    }
  });
  assert.equal(calls, 0);
});

test('relay passes the store through and returns the lookup result', async () => {
  let seen;
  await withRelay(async options => { seen = options; return { stores: [{ id: '468' }] }; }, async base => {
    const r = await fetch(base + query, { headers: { 'x-relay-secret': secret } });
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).stores, [{ id: '468' }]);
  });
  assert.equal(seen.storeId, '482');
});

test('relay asks for shipping only, without a store lookup, when no store is given', async () => {
  let seen;
  await withRelay(async options => { seen = options; return { stores: [] }; }, async base => {
    await fetch(`${base}/fulfillment?sku=6509660&zipCode=10001&condition=0`, { headers: { 'x-relay-secret': secret } });
  });
  assert.equal(seen.storeId, null);
});

test('relay reports upstream failures as 502 and rejects short secrets', async () => {
  await withRelay(async () => { throw new Error('Fulfillment API HTTP 520'); }, async base => {
    const r = await fetch(base + query, { headers: { 'x-relay-secret': secret } });
    assert.equal(r.status, 502);
    assert.match((await r.json()).error, /520/);
  });
  assert.throws(() => createRelay({ secret: 'short' }), /32 characters/);
});
