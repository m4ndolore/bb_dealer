import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchDealsResult,
  fetchOpenBoxProductsForSkus,
} from '../src/bestbuy.js';

function environment(cached = null) {
  const writes = [];
  return {
    BESTBUY_API_KEY: 'test-only',
    BESTBUY_CACHE_TTL_SECONDS: '43200',
    BESTBUY_CACHE_RETENTION_SECONDS: '172800',
    writes,
    DEAL_CACHE: {
      get: async () => cached,
      put: async (key, value, options) => {
        writes.push({ key, value: JSON.parse(value), options });
      },
    },
  };
}

const dailyLimitMessage = 'The provided API Key has reached the daily limit allotted to it.';

test('batches Open Box lookups into at most 100 SKUs per request', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests.push(decodeURIComponent(String(url)));
    return Response.json({ results: [] });
  });

  const skus = Array.from({ length: 150 }, (_, index) => String(6500000 + index));
  await fetchOpenBoxProductsForSkus('test-only', skus);

  assert.equal(requests.length, 2);
  assert.match(requests[0], /openBox\(sku in\(/);
  assert.doesNotMatch(requests[0], /\/products\/\d+\/openBox/);
  assert.equal(requests[0].match(/\d{7}/g).length, 100);
  assert.equal(requests[1].match(/\d{7}/g).length, 50);
});

test('normal requests serve the cached snapshot without calling Best Buy', async (t) => {
  const cached = {
    timestamp: Date.now() - (13 * 60 * 60 * 1000),
    deals: [{ id: 'cached-deal' }],
  };
  const env = environment(cached);
  t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected upstream request'));

  const result = await fetchDealsResult(env.BESTBUY_API_KEY, env);

  assert.equal(result.cached, true);
  assert.equal(result.stale, true);
  assert.deepEqual(result.deals, cached.deals);
  assert.equal(env.writes.length, 0);
});

test('Best Buy snapshots remain fresh for 12 hours', async (t) => {
  const cached = {
    timestamp: Date.now() - (11 * 60 * 60 * 1000),
    deals: [{ id: 'cached-deal' }],
  };
  const env = environment(cached);
  t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected upstream request'));

  const result = await fetchDealsResult(env.BESTBUY_API_KEY, env);

  assert.equal(result.cached, true);
  assert.equal(result.stale, false);
});

test('a daily quota failure preserves stale data and reports the real error', async (t) => {
  const cached = {
    timestamp: Date.now() - (13 * 60 * 60 * 1000),
    deals: [{ id: 'cached-deal' }],
  };
  const env = environment(cached);
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({ errorMessage: dailyLimitMessage }, { status: 403 });
  });

  const result = await fetchDealsResult(env.BESTBUY_API_KEY, env, { forceRefresh: true });

  assert.equal(requests, 1);
  assert.equal(result.cached, true);
  assert.equal(result.stale, true);
  assert.deepEqual(result.deals, cached.deals);
  assert.match(result.upstreamError, new RegExp(dailyLimitMessage.replace('.', '\\.')));
  assert.equal(env.writes.length, 1);
  assert.equal(env.writes[0].options.expirationTtl, 172800);
  assert.match(env.writes[0].value.lastRefreshError, /daily limit/);
});

test('cached refresh errors remain visible to subsequent requests', async (t) => {
  const cached = {
    timestamp: Date.now() - (13 * 60 * 60 * 1000),
    deals: [{ id: 'cached-deal', discount: 25 }],
    lastRefreshError: `Best Buy API HTTP 403: ${dailyLimitMessage}`,
  };
  const env = environment(cached);
  t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected upstream request'));

  const result = await fetchDealsResult(env.BESTBUY_API_KEY, env);

  assert.equal(result.deals.length, 1);
  assert.equal(result.cached, true);
  assert.equal(result.stale, true);
  assert.equal(result.timestamp, cached.timestamp);
  assert.equal(result.upstreamError, cached.lastRefreshError);
});

test('a daily quota failure without cache is returned verbatim', async (t) => {
  const env = environment();
  t.mock.method(globalThis, 'fetch', async () => (
    Response.json({ errorMessage: dailyLimitMessage }, { status: 403 })
  ));

  await assert.rejects(
    fetchDealsResult(env.BESTBUY_API_KEY, env, { forceRefresh: true }),
    new RegExp(dailyLimitMessage.replace('.', '\\.')),
  );
});

test('API content older than 72 hours is not served', async (t) => {
  const cached = {
    timestamp: Date.now() - (73 * 60 * 60 * 1000),
    deals: [{ id: 'too-old' }],
  };
  const env = environment(cached);
  t.mock.method(globalThis, 'fetch', async () => (
    Response.json({ errorMessage: dailyLimitMessage }, { status: 403 })
  ));

  await assert.rejects(
    fetchDealsResult(env.BESTBUY_API_KEY, env),
    new RegExp(dailyLimitMessage.replace('.', '\\.')),
  );
});
