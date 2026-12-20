#!/usr/bin/env node
// Open-box stock relay. Runs on gauntlet, whose home IP Best Buy does not block,
// and is reached by the Worker through the Cloudflare tunnel.
//
//   GET /health
//   GET /fulfillment?sku=&zipCode=&condition=&storeId=   header x-relay-secret
//
// It makes one read-only request to www.bestbuy.com's fulfillment endpoint.
// No browser, cookies or API key: the Worker resolves storeId with api.bestbuy.com.
const http = require('node:http');
const { createHash, timingSafeEqual } = require('node:crypto');
const { validate } = require('../lib/store-core');
const { fetchFulfillment } = require('../lib/fulfillment-availability');

const digest = value => createHash('sha256').update(String(value)).digest();

function createRelay({ secret, lookup = fetchFulfillment }) {
  if (!secret || secret.length < 32) throw new Error('RELAY_SECRET must be at least 32 characters');
  const expected = digest(secret);
  const send = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  return async (req, res) => {
    const url = new URL(req.url, 'http://relay');
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    if (url.pathname === '/health') return send(res, 200, { ok: true });
    if (url.pathname !== '/fulfillment') return send(res, 404, { error: 'Not found' });
    if (!timingSafeEqual(digest(req.headers['x-relay-secret'] || ''), expected)) {
      return send(res, 401, { error: 'Unauthorized' });
    }
    const q = url.searchParams;
    const options = { sku: q.get('sku'), zipCode: q.get('zipCode'), condition: q.get('condition'),
      storeId: q.get('storeId') || null, retries: 1 };
    try {
      validate(options);
      if (options.storeId !== null && !/^\d{1,6}$/.test(options.storeId)) throw new Error('Invalid store ID');
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
    try {
      return send(res, 200, await lookup(options));
    } catch (error) {
      return send(res, 502, { error: error.message });
    }
  };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8792);
  const handler = createRelay({ secret: process.env.RELAY_SECRET });
  // Loopback only: cloudflared on the same host is the sole client.
  http.createServer(handler).listen(port, '127.0.0.1', () => console.log(`relay listening on 127.0.0.1:${port}`));
}

module.exports = { createRelay };
