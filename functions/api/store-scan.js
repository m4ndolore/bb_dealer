import { json, jsonError } from '../_lib/http.js';
import { launchBrowser, newPreparedPage, DEFAULT_UA } from '../_lib/browser.js';

function buildStorePinnedUrl({ storeId, browsedCategory = 'pcmcat748300666861', extraFacets = [], st }) {
  const facets = [
    `storepickupstores_facet=Store Availability - In Store Pickup~${storeId}`,
    ...extraFacets,
  ].join('^');

  const params = new URLSearchParams({
    browsedCategory,
    id: 'pcat17071',
    qp: facets,
    st: st || '',
  });
  return `https://www.bestbuy.com/site/searchpage.jsp?${params.toString()}`;
}

// GET /api/store-scan?storeId=...&q=...&ram=16&facet=...
export async function onRequestGet({ request, env }) {
  if (!env.BROWSER) return jsonError('BROWSER binding missing', 500);

  const url = new URL(request.url);
  const storeId = url.searchParams.get('storeId');
  const q = url.searchParams.get('q') || '';
  const ram = url.searchParams.get('ram');
  const extraFacets = url.searchParams.getAll('facet');

  if (!storeId) return jsonError('storeId required', 400);

  if (ram) {
    const trimmed = String(ram).trim();
    const ramLabel = /^\d+$/.test(trimmed) ? `${trimmed} gigabytes` : trimmed;
    extraFacets.push(`systemmemoryram_facet=RAM~${ramLabel}`);
  }

  const target = buildStorePinnedUrl({ storeId, st: q, extraFacets });

  let browser;
  try {
    browser = await launchBrowser(env);
    const page = await newPreparedPage(browser, { userAgent: DEFAULT_UA });
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 25000 });

    const results = await page.$$eval('li.sku-item', (nodes) =>
      nodes.slice(0, 50).map((n) => {
        const titleEl = n.querySelector('h4.sku-title');
        const title = (titleEl?.innerText || '').trim();
        const linkEl = titleEl?.querySelector('a') || n.querySelector('a');
        const href = linkEl?.getAttribute('href') || '';
        const priceText = (
          n.querySelector('.priceView-customer-price')?.innerText ||
          n.querySelector('.priceView-hero-price')?.innerText ||
          n.querySelector('.priceView-layout-large')?.innerText ||
          ''
        ).trim();
        const openBoxText = (
          n.querySelector('.open-box-message')?.innerText ||
          n.querySelector('.open-box-condition')?.innerText ||
          n.querySelector('.open-box')?.innerText ||
          ''
        ).trim();
        let sku = null;
        const m1 = href.match(/skuId=(\d{7})/);
        const m2 = href.match(/\/sku\/(\d{7})/);
        sku = (m1 && m1[1]) || (m2 && m2[1]) || null;
        return { sku, href, title, priceText, openBoxText };
      }),
    );

    return json({ url: target, results });
  } catch (e) {
    return jsonError(e.message || String(e), 500);
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
