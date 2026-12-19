const { retry, sleep } = require('./store-core');
const { createDeal } = require('./normalize');
const MAX_PAGES = 10;
const PAGE_DELAY_MS = 1000;
const RATE_LIMIT_BACKOFF_MS = 3000;

async function apiError(response) {
  let detail = '';
  try {
    const body = await response.json();
    detail = body.errorMessage || body.message || body.error?.message || '';
  } catch {}
  const error = new Error(`Best Buy API HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  // The per-second limit clears in a few seconds; the daily quota does not.
  error.rateLimited = response.status === 403 && /per second limit/i.test(detail);
  error.permanent = !error.rateLimited && [400, 401, 403, 404].includes(response.status);
  return error;
}

async function listMacBooks(apiKey, log = () => {}, { delay = sleep } = {}) {
  if (!apiKey) throw new Error('Set BESTBUY_API_KEY in .env or .env.local');
  const products = [];
  let pages = 1;
  for (let page = 1; page <= pages; page++) {
    if (page > 1) await delay(PAGE_DELAY_MS);
    const data = await retry(async () => {
      const url = new URL('https://api.bestbuy.com/beta/products/openBox(categoryId=pcmcat138500050001)');
      url.search = new URLSearchParams({ apiKey, pageSize: '100', page: String(page) });
      const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw await apiError(response);
      const data = await response.json();
      if (!Array.isArray(data.results)) throw new Error('Unexpected Open Box response');
      return data;
    }, { log, retries: 4, delay: (ms, error) => delay(error?.rateLimited ? Math.max(ms, RATE_LIMIT_BACKOFF_MS) : ms) });
    pages = Math.min(data.metadata?.page?.total || 1, MAX_PAGES);
    log(`Open Box page ${page}/${pages}: ${data.results.length} laptop products`);
    products.push(...data.results);
  }
  const macs = products.filter(p => /MacBook/i.test(p.names?.title) && /\bM\d+\b/i.test(p.names?.title));
  const deals = macs.flatMap(p => (p.offers || []).map(o => createDeal({
    id: `bestbuy-${p.sku}-${o.listingId || o.condition}`, source: 'bestbuy', category: 'laptops',
    name: p.names.title, brand: 'Apple', sku: p.sku, condition: `Open-Box ${o.condition[0].toUpperCase()}${o.condition.slice(1)}`,
    currentPrice: o.prices.current, originalPrice: o.prices.regular || p.prices.regular,
    availability: o.onlineAvailability ? (o.inStoreAvailability ? 'both' : 'online') : 'in-store',
    url: `https://www.bestbuy.com/site/${p.sku}.p?skuId=${p.sku}#tab=buyingOptions`, image: p.images?.standard,
    ram: Number(p.names.title.match(/(\d+)\s*GB\s*(?:Memory|RAM|Unified)/i)?.[1]) || null,
    storage: p.names.title.match(/(\d+(?:TB|GB))\s*SSD/i)?.[1] || null,
    screenSize: p.names.title.match(/(\d{2}(?:\.\d)?)["-]/)?.[1] || null,
    processor: p.names.title.match(/\bM\d+(?:\s+(?:Pro|Max|Ultra))?\b/i)?.[0],
    modelType: /MacBook Air/i.test(p.names.title) ? 'MacBook Air' : 'MacBook Pro'
  }))).sort((a,b) => b.discount - a.discount || b.savings - a.savings);
  return { laptopCount: products.length, macBookCount: macs.length, offerCount: deals.length, deals, generatedAt: Date.now() };
}
module.exports = { listMacBooks };
