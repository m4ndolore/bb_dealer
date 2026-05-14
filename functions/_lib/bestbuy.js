import { createDeal } from './normalize.js';
import { detectCategory } from './categories.js';
import { parseProcessor, parseModelType, parseBrand } from './parse.js';
import { delay } from './http.js';

export const SOURCE = 'bestbuy';

export const CATEGORY_IDS = {
  laptops: 'pcmcat247400050001',
  tablets: 'pcmcat209000050006',
  storage: 'pcmcat212600050008',
  desktops: 'abcat0501000',
};

async function getJson(url) {
  const r = await fetch(url, { headers: { accept: 'application/json' } });
  if (r.status === 200) return r.json();
  if (r.status === 403) throw new Error('403 Forbidden - possibly rate limited');
  if (r.status === 429) throw new Error('Rate limited - too many requests');
  const text = await r.text().catch(() => '');
  throw new Error(`API returned ${r.status}: ${text.slice(0, 100)}`);
}

async function fetchCategoryOffers(apiKey, categoryId) {
  const baseUrl = `https://api.bestbuy.com/beta/products/openBox(categoryId=${categoryId})?apiKey=${apiKey}&pageSize=100`;
  let allOffers = [];
  let page = 1;
  let hasMore = true;
  let retries = 0;
  while (hasMore) {
    try {
      const data = await getJson(`${baseUrl}&page=${page}`);
      retries = 0;
      if (data.results?.length) {
        const totalPages = data.metadata?.page?.total || 1;
        allOffers = allOffers.concat(data.results);
        if (page >= totalPages) hasMore = false;
        else { page++; await delay(1000); }
      } else hasMore = false;
    } catch (e) {
      if (e.message.includes('403') && retries < 3) {
        retries++; await delay(3000); continue;
      }
      hasMore = false;
    }
  }
  return allOffers;
}

async function fetchClearanceProducts(apiKey, categoryId) {
  const baseUrl = `https://api.bestbuy.com/v1/products(categoryPath.id=${categoryId}&clearance=true)?apiKey=${apiKey}&format=json&pageSize=100&show=sku,name,regularPrice,salePrice,onlineAvailability,inStoreAvailability,manufacturer,image,categoryPath`;
  let all = [];
  let page = 1;
  let hasMore = true;
  let retries = 0;
  while (hasMore) {
    try {
      const data = await getJson(`${baseUrl}&page=${page}`);
      retries = 0;
      if (data.products?.length) {
        const totalPages = data.totalPages || 1;
        all = all.concat(data.products);
        if (page >= totalPages) hasMore = false;
        else { page++; await delay(1000); }
      } else hasMore = false;
    } catch (e) {
      if (e.message.includes('403') && retries < 3) {
        retries++; await delay(3000); continue;
      }
      hasMore = false;
    }
  }
  return all;
}

async function fetchDealsBySearch(apiKey, term, dealType) {
  let filter = '';
  if (dealType === 'clearance') filter = '&clearance=true';
  else if (dealType === 'onSale') filter = '&onSale=true';
  else if (dealType === 'both') filter = '&(clearance=true|onSale=true)';

  const baseUrl = `https://api.bestbuy.com/v1/products(search=${encodeURIComponent(term)}${filter})?apiKey=${apiKey}&format=json&pageSize=100&show=sku,name,regularPrice,salePrice,onlineAvailability,inStoreAvailability,manufacturer,image,categoryPath,percentSavings`;
  let all = [];
  let page = 1;
  let hasMore = true;
  let retries = 0;
  while (hasMore && page <= 10) {
    try {
      const data = await getJson(`${baseUrl}&page=${page}`);
      retries = 0;
      if (data.products?.length) {
        const totalPages = Math.min(data.totalPages || 1, 10);
        all = all.concat(data.products);
        if (page >= totalPages) hasMore = false;
        else { page++; await delay(1000); }
      } else hasMore = false;
    } catch (e) {
      if (e.message.includes('403') && retries < 3) {
        retries++; await delay(3000); continue;
      }
      hasMore = false;
    }
  }
  return all;
}

function normalizeClearanceProduct(product) {
  const title = product.name || '';
  const text = title;
  const processor = parseProcessor(text);
  const ramMatch = text.match(/(\d+)\s*GB\s*(Memory|RAM|Unified)/i);
  const ram = ramMatch ? parseInt(ramMatch[1], 10) : null;
  const storageMatch = text.match(/(\d+(?:TB|GB))\s*SSD/i);
  const storage = storageMatch ? storageMatch[1] : null;
  const sizeMatch = title.match(/(\d{2}(?:\.\d)?)["-]/);
  const screenSize = sizeMatch ? sizeMatch[1] + '"' : null;
  const modelType = parseModelType(title);

  const originalPrice = product.regularPrice || 0;
  const currentPrice = product.salePrice || product.regularPrice || 0;
  const online = product.onlineAvailability ?? false;
  const inStore = product.inStoreAvailability ?? false;
  let availability = 'online';
  if (online && inStore) availability = 'both';
  else if (inStore && !online) availability = 'in-store';

  const productUrl = `https://www.bestbuy.com/site/${product.sku}.p?skuId=${product.sku}`;
  return createDeal({
    id: `bestbuy-clearance-${product.sku}`,
    source: SOURCE,
    category: detectCategory(text),
    name: title || `SKU ${product.sku}`,
    brand: product.manufacturer || parseBrand(title) || '',
    originalPrice,
    currentPrice,
    condition: 'Clearance',
    availability,
    url: productUrl,
    image: product.image || '',
    sku: product.sku,
    processor,
    modelType,
    screenSize,
    ram,
    storage,
  });
}

function normalizeOffer(product, offer = null) {
  const text = [
    product.names?.title,
    product.names?.short,
    product.descriptions?.short,
    product.name,
  ].filter(Boolean).join(' ');
  const title = product.names?.title || product.name || '';

  const processor = parseProcessor(text);
  const ramMatch = text.match(/(\d+)\s*GB\s*(Memory|RAM|Unified)/i);
  const ram = ramMatch ? parseInt(ramMatch[1], 10) : null;
  const storageMatch = text.match(/(\d+(?:TB|GB))\s*SSD/i);
  const storage = storageMatch ? storageMatch[1] : null;
  const sizeMatch = title.match(/(\d{2}(?:\.\d)?)["-]/);
  const screenSize = sizeMatch ? sizeMatch[1] + '"' : null;
  const modelType = parseModelType(title);

  const originalPrice = offer?.prices?.regular || product.prices?.regular || 0;
  const currentPrice = offer?.prices?.current || product.prices?.current || 0;

  let condition = 'open-box';
  const cond = (offer?.condition || '').toLowerCase();
  if (cond === 'excellent' || cond === 'certified') condition = 'Open-Box Excellent';
  else if (cond === 'good') condition = 'Open-Box Good';
  else if (cond === 'satisfactory') condition = 'Open-Box Satisfactory';
  else if (cond === 'fair') condition = 'Open-Box Fair';

  const online = offer?.onlineAvailability ?? product.onlineAvailability ?? false;
  const inStore = offer?.inStoreAvailability ?? product.inStoreAvailability ?? false;
  let availability = 'online';
  if (online && inStore) availability = 'both';
  else if (inStore && !online) availability = 'in-store';

  const productUrl = `https://www.bestbuy.com/site/${product.sku}.p?skuId=${product.sku}#tab=buyingOptions`;

  return createDeal({
    id: `bestbuy-${product.sku}-${offer?.listingId || 'base'}`,
    source: SOURCE,
    category: detectCategory(text),
    name: title || `SKU ${product.sku}`,
    brand: product.manufacturer || parseBrand(title) || '',
    originalPrice,
    currentPrice,
    condition,
    availability,
    url: productUrl,
    image: product.images?.standard || '',
    sku: product.sku,
    listingId: offer?.listingId,
    processor,
    modelType,
    screenSize,
    ram,
    storage,
  });
}

export async function fetchBestBuyDeals(apiKey, options = {}) {
  const { categories = Object.keys(CATEGORY_IDS) } = options;

  // Validate API key
  await getJson(`https://api.bestbuy.com/v1/products(sku=6593548)?apiKey=${apiKey}&format=json&show=sku`);

  let allDeals = [];

  for (const categoryKey of categories) {
    const categoryId = CATEGORY_IDS[categoryKey];
    if (!categoryId) continue;
    const offers = await fetchCategoryOffers(apiKey, categoryId);
    for (const product of offers) {
      const productOffers = product.offers || [];
      if (productOffers.length === 0) allDeals.push(normalizeOffer(product));
      else for (const offer of productOffers) allDeals.push(normalizeOffer(product, offer));
    }
    await delay(2000);
  }

  for (const categoryKey of categories) {
    const categoryId = CATEGORY_IDS[categoryKey];
    if (!categoryId) continue;
    const products = await fetchClearanceProducts(apiKey, categoryId);
    for (const product of products) allDeals.push(normalizeClearanceProduct(product));
    await delay(2000);
  }

  const seenSkus = new Set(allDeals.map(d => d.sku));
  for (const term of ['laptop', 'notebook', 'chromebook']) {
    try {
      const products = await fetchDealsBySearch(apiKey, term, 'clearance');
      for (const product of products) {
        if (seenSkus.has(String(product.sku))) continue;
        seenSkus.add(String(product.sku));
        if ((product.percentSavings || 0) >= 5) allDeals.push(normalizeClearanceProduct(product));
      }
      await delay(2000);
    } catch {
      /* ignore search errors */
    }
  }

  return allDeals;
}
