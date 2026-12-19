const test = require('node:test');
const assert = require('node:assert/strict');
const { listMacBooks } = require('../lib/macbook-listing');

test('MacBook listing preserves a daily quota error without retrying it', async (t) => {
  const message = 'The provided API Key has reached the daily limit allotted to it.';
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({ errorMessage: message }, { status: 403 });
  });

  await assert.rejects(listMacBooks('test-only'), new RegExp(message.replace('.', '\\.')));
  assert.equal(requests, 1);
});

test('MacBook listing backs off and retries a per-second rate limit', async (t) => {
  const message = 'The provided API Key has reached the per second limit allotted to it.';
  let requests = 0;
  const waits = [];
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    if (requests === 1) return Response.json({ errorMessage: message }, { status: 403 });
    return Response.json({ metadata: { page: { total: 1 } }, results: [] });
  });

  const result = await listMacBooks('test-only', () => {}, { delay: async ms => { waits.push(ms); } });
  assert.equal(requests, 2);
  assert.equal(result.laptopCount, 0);
  assert.ok(waits.some(ms => ms >= 3000), `expected a backoff of at least 3s, got ${waits}`);
});

test('MacBook listing paces page requests at least one second apart', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ metadata: { page: { total: 3 } }, results: [] }));
  const waits = [];
  await listMacBooks('test-only', () => {}, { delay: async ms => { waits.push(ms); } });
  assert.deepEqual(waits, [1000, 1000]);
});
