import { json, jsonError } from '../../_lib/http.js';
import { launchBrowser, newPreparedPage, DEFAULT_UA } from '../../_lib/browser.js';
import { getStoreByNumber } from '../../_lib/microcenter-stores.js';
import { sortStoresByDistance } from '../../_lib/geo.js';

// GET /api/microcenter-stores/:id?zipCode=XXXXX&url=...
export async function onRequestGet({ params, request, env }) {
  const productId = params.id;
  const url = new URL(request.url);
  const zipCode = url.searchParams.get('zipCode') || '';
  const productUrl = url.searchParams.get('url');

  if (!productId && !productUrl) return jsonError('Product ID or URL required', 400);
  const targetUrl = productUrl || `https://www.microcenter.com/product/${productId}/`;

  let browser;
  try {
    browser = await launchBrowser(env);
    const page = await newPreparedPage(browser, { userAgent: DEFAULT_UA });
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });

    const inventory = await page.evaluate(() => {
      if (typeof window.inventory !== 'undefined') return window.inventory;
      const scripts = document.querySelectorAll('script');
      for (const s of scripts) {
        const text = s.textContent || '';
        const m = text.match(/var\s+inventory\s*=\s*(\[[\s\S]*?\]);/);
        if (m) {
          try { return JSON.parse(m[1]); } catch { /* ignore */ }
        }
      }
      return null;
    });

    if (!inventory) return json({ error: 'No inventory data found', stores: [] });

    const withStock = inventory
      .filter((it) => it.qoh > 0 && it.storeNumber !== '029')
      .map((it) => {
        const d = getStoreByNumber(it.storeNumber);
        if (!d) {
          return {
            storeNumber: it.storeNumber,
            name: it.storeName,
            stockCount: it.qoh,
            address: '',
            city: '',
            state: '',
            zip: '',
          };
        }
        return {
          storeNumber: it.storeNumber,
          name: d.name,
          stockCount: it.qoh,
          address: d.address,
          city: d.city,
          state: d.state,
          zip: d.zip,
          lat: d.lat,
          lng: d.lng,
        };
      });

    const sorted = zipCode ? sortStoresByDistance(zipCode, withStock) : withStock;
    return json({
      stores: sorted,
      totalStores: inventory.length,
      storesWithStock: sorted.length,
    });
  } catch (e) {
    return jsonError(e.message || String(e), 500, { stores: [] });
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
