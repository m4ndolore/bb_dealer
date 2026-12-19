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
