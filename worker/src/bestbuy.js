/**
 * Best Buy Open Box and Clearance API adapter (ESM port for CF Workers)
 *
 * Replaces Node https.get with native fetch(), and file-based cache with KV.
 */

import { createDeal } from './normalize.js';
import { detectCategory } from './categories.js';

const SOURCE = 'bestbuy';

// Best Buy category IDs for Open Box API
const CATEGORY_IDS = {
  laptops: 'pcmcat247400050001',
  tablets: 'pcmcat209000050006',
  storage: 'pcmcat212600050008',
  desktops: 'abcat0501000',
};

const OPEN_BOX_SEARCH_TERMS = [
  'Dell laptop',
  'Dell desktop',
  'HP laptop',
  'HP desktop',
  'Lenovo laptop',
  'Lenovo desktop',
  'ASUS laptop',
  'Acer laptop',
  'Microsoft Surface',
  'Samsung Galaxy Book',
  'MSI laptop',
  'Razer laptop',
];

// ---------------------------------------------------------------------------
// Fetch helper — native fetch() replacing Node https.get
// ---------------------------------------------------------------------------

async function apiFetch(url) {
  const res = await fetch(url);
  if (res.status === 403) throw new Error('403 Forbidden - possibly rate limited');
  if (res.status === 429) throw new Error('Rate limited - too many requests');
  if (!res.ok) throw new Error(`API returned ${res.status}`);
  return res.json();
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Parsers (ported verbatim)
// ---------------------------------------------------------------------------

function parseProcessor(text) {
  if (/M5\s*Max/i.test(text)) return 'M5 Max';
  if (/M5\s*Pro/i.test(text)) return 'M5 Pro';
  if (/\bM5\b/i.test(text)) return 'M5';
  if (/M4\s*Max/i.test(text)) return 'M4 Max';
  if (/M4\s*Pro/i.test(text)) return 'M4 Pro';
  if (/\bM4\b/i.test(text)) return 'M4';
  if (/M3\s*Max/i.test(text)) return 'M3 Max';
  if (/M3\s*Pro/i.test(text)) return 'M3 Pro';
  if (/\bM3\b/i.test(text)) return 'M3';
  if (/M2\s*Max/i.test(text)) return 'M2 Max';
  if (/M2\s*Pro/i.test(text)) return 'M2 Pro';
  if (/\bM2\b/i.test(text)) return 'M2';
  if (/M1\s*Max/i.test(text)) return 'M1 Max';
  if (/M1\s*Pro/i.test(text)) return 'M1 Pro';
  if (/\bM1\b/i.test(text)) return 'M1';
  return null;
}

function parseModelType(title) {
  // Apple models
  if (/MacBook Air/i.test(title)) return 'MacBook Air';
  if (/MacBook Pro/i.test(title)) return 'MacBook Pro';
  if (/Mac Mini/i.test(title)) return 'Mac Mini';
  if (/Mac Studio/i.test(title)) return 'Mac Studio';
  if (/iPad Pro/i.test(title)) return 'iPad Pro';
  if (/iPad Air/i.test(title)) return 'iPad Air';
  if (/\biPad\b/i.test(title)) return 'iPad';
  // HP models
  if (/OmniBook/i.test(title)) return 'OmniBook';
  if (/Spectre/i.test(title)) return 'Spectre';
  if (/Envy/i.test(title)) return 'Envy';
  if (/Pavilion/i.test(title)) return 'Pavilion';
  if (/Omen/i.test(title)) return 'Omen';
  // Dell models
  if (/\bXPS\b/i.test(title)) return 'XPS';
  if (/Inspiron/i.test(title)) return 'Inspiron';
  if (/Latitude/i.test(title)) return 'Latitude';
  if (/Alienware/i.test(title)) return 'Alienware';
  // Lenovo models
  if (/ThinkPad/i.test(title)) return 'ThinkPad';
  if (/IdeaPad/i.test(title)) return 'IdeaPad';
  if (/\bYoga\b/i.test(title)) return 'Yoga';
  if (/Legion/i.test(title)) return 'Legion';
  // ASUS models
  if (/ZenBook/i.test(title)) return 'ZenBook';
  if (/VivoBook/i.test(title)) return 'VivoBook';
  if (/\bROG\b/i.test(title)) return 'ROG';
  if (/\bTUF\b/i.test(title)) return 'TUF';
  // Microsoft
  if (/Surface Pro/i.test(title)) return 'Surface Pro';
  if (/Surface Laptop/i.test(title)) return 'Surface Laptop';
  if (/Surface Book/i.test(title)) return 'Surface Book';
  // Other
  if (/Chromebook/i.test(title)) return 'Chromebook';
  if (/Galaxy Book/i.test(title)) return 'Galaxy Book';
  if (/\bGram\b/i.test(title)) return 'Gram';
  if (/Razer Blade/i.test(title)) return 'Razer Blade';
  if (/Galaxy Tab/i.test(title)) return 'Galaxy Tab';
  return null;
}

function parseBrand(text) {
  const dashMatch = text.match(/^([A-Za-z]+(?:\s+[A-Za-z]+)?)\s*-\s*/);
  if (dashMatch) {
    const brand = dashMatch[1].trim();
    const knownBrands = [
      'Apple', 'HP', 'Dell', 'Lenovo', 'ASUS', 'Acer',
      'Microsoft', 'Samsung', 'LG', 'Razer', 'MSI', 'Alienware', 'Google',
    ];
    for (const known of knownBrands) {
      if (brand.toLowerCase() === known.toLowerCase()) {
        return known;
      }
    }
    return brand;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Normalizers
// ---------------------------------------------------------------------------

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

  const originalPrice = offer?.prices?.regular || product.prices?.regular || product.regularPrice || 0;
  const currentPrice = offer?.prices?.current || product.prices?.current || product.salePrice || product.regularPrice || 0;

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
  const offerId = offer?.listingId || [
    offer?.condition,
    offer?.prices?.current,
    offer?.prices?.regular,
  ].filter(value => value !== undefined && value !== null && value !== '').join('-') || 'base';

  return createDeal({
    id: `bestbuy-${product.sku}-${offerId}`,
    source: SOURCE,
    category: detectCategory(text),
    name: title || `SKU ${product.sku}`,
    brand: product.manufacturer || parseBrand(title) || '',
    originalPrice,
    currentPrice,
    condition,
    availability,
    url: productUrl,
    image: product.images?.standard || product.image || '',
    sku: product.sku,
    listingId: offer?.listingId,
    processor,
    modelType,
    screenSize,
    ram,
    storage,
  });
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

// ---------------------------------------------------------------------------
// Category-based fetchers
// ---------------------------------------------------------------------------

async function fetchCategoryOffers(apiKey, categoryId, categoryName) {
  const baseUrl = `https://api.bestbuy.com/beta/products/openBox(categoryId=${categoryId})?apiKey=${apiKey}&pageSize=100`;

  let allOffers = [];
  let page = 1;
  let hasMore = true;
  let retryCount = 0;
  const MAX_RETRIES = 3;

  console.log(`  Fetching ${categoryName}...`);

  while (hasMore) {
    try {
      const url = `${baseUrl}&page=${page}`;
      const data = await apiFetch(url);

      retryCount = 0;

      if (data.results && data.results.length > 0) {
        const totalPages = data.metadata?.page?.total || 1;
        console.log(`    Page ${page}/${totalPages}: ${data.results.length} products`);
        allOffers = allOffers.concat(data.results);

        if (page >= totalPages) {
          hasMore = false;
        } else {
          page++;
          await delay(1000);
        }
      } else {
        hasMore = false;
      }
    } catch (e) {
      console.log(`    Page ${page} failed: ${e.message}`);
      if (e.message.includes('403') && retryCount < MAX_RETRIES) {
        retryCount++;
        console.log(`    Rate limited, waiting 3s... (retry ${retryCount}/${MAX_RETRIES})`);
        await delay(3000);
        continue;
      }
      hasMore = false;
    }
  }

  return allOffers;
}

async function fetchClearanceProducts(apiKey, categoryId, categoryName) {
  const baseUrl = `https://api.bestbuy.com/v1/products(categoryPath.id=${categoryId}&clearance=true)?apiKey=${apiKey}&format=json&pageSize=100&show=sku,name,regularPrice,salePrice,onlineAvailability,inStoreAvailability,manufacturer,image,categoryPath`;

  let allProducts = [];
  let page = 1;
  let hasMore = true;
  let retryCount = 0;
  const MAX_RETRIES = 3;

  console.log(`  Fetching ${categoryName} clearance...`);

  while (hasMore) {
    try {
      const url = `${baseUrl}&page=${page}`;
      const data = await apiFetch(url);

      retryCount = 0;

      if (data.products && data.products.length > 0) {
        const totalPages = data.totalPages || 1;
        console.log(`    Page ${page}/${totalPages}: ${data.products.length} clearance items`);
        allProducts = allProducts.concat(data.products);

        if (page >= totalPages) {
          hasMore = false;
        } else {
          page++;
          await delay(1000);
        }
      } else {
        hasMore = false;
      }
    } catch (e) {
      console.log(`    Page ${page} failed: ${e.message}`);
      if (e.message.includes('403') && retryCount < MAX_RETRIES) {
        retryCount++;
        console.log(`    Rate limited, waiting 3s... (retry ${retryCount}/${MAX_RETRIES})`);
        await delay(3000);
        continue;
      }
      hasMore = false;
    }
  }

  return allProducts;
}

async function fetchDealsBySearch(apiKey, searchTerm, dealType) {
  let filter = '';
  if (dealType === 'clearance') filter = '&clearance=true';
  else if (dealType === 'onSale') filter = '&onSale=true';
  else if (dealType === 'both') filter = '&(clearance=true|onSale=true)';

  const baseUrl = `https://api.bestbuy.com/v1/products(search=${encodeURIComponent(searchTerm)}${filter})?apiKey=${apiKey}&format=json&pageSize=100&show=sku,name,regularPrice,salePrice,onlineAvailability,inStoreAvailability,manufacturer,image,categoryPath,percentSavings`;

  let allProducts = [];
  let page = 1;
  let hasMore = true;
  let retryCount = 0;
  const MAX_RETRIES = 3;

  console.log(`  Fetching "${searchTerm}" ${dealType}...`);

  while (hasMore && page <= 10) {
    try {
      const url = `${baseUrl}&page=${page}`;
      const data = await apiFetch(url);
      retryCount = 0;

      if (data.products && data.products.length > 0) {
        const totalPages = Math.min(data.totalPages || 1, 10);
        console.log(`    Page ${page}/${totalPages}: ${data.products.length} items`);
        allProducts = allProducts.concat(data.products);

        if (page >= totalPages) {
          hasMore = false;
        } else {
          page++;
          await delay(1000);
        }
      } else {
        hasMore = false;
      }
    } catch (e) {
      console.log(`    Page ${page} failed: ${e.message}`);
      if (e.message.includes('403') && retryCount < MAX_RETRIES) {
        retryCount++;
        await delay(3000);
        continue;
      }
      hasMore = false;
    }
  }

  return allProducts;
}

// ---------------------------------------------------------------------------
// Supplemental search-based Open Box fetchers
// ---------------------------------------------------------------------------

async function fetchProductsBySearch(apiKey, searchTerm) {
  const showFields = [
    'sku', 'name', 'regularPrice', 'salePrice',
    'onlineAvailability', 'inStoreAvailability',
    'manufacturer', 'image', 'categoryPath', 'shortDescription',
  ].join(',');
  const baseUrl = `https://api.bestbuy.com/v1/products(search=${encodeURIComponent(searchTerm)})?apiKey=${apiKey}&format=json&pageSize=100&show=${showFields}`;

  let allProducts = [];
  let page = 1;
  let hasMore = true;
  let retryCount = 0;
  const MAX_RETRIES = 3;
  const MAX_PAGES = 5;

  console.log(`  Searching products for "${searchTerm}"...`);

  while (hasMore && page <= MAX_PAGES) {
    try {
      const url = `${baseUrl}&page=${page}`;
      const data = await apiFetch(url);
      retryCount = 0;

      if (data.products && data.products.length > 0) {
        const totalPages = Math.min(data.totalPages || 1, MAX_PAGES);
        console.log(`    Page ${page}/${totalPages}: ${data.products.length} products`);
        allProducts = allProducts.concat(data.products);

        if (page >= totalPages) {
          hasMore = false;
        } else {
          page++;
          await delay(500);
        }
      } else {
        hasMore = false;
      }
    } catch (e) {
      console.log(`    Product search page ${page} failed: ${e.message}`);
      if ((e.message.includes('403') || e.message.includes('429')) && retryCount < MAX_RETRIES) {
        retryCount++;
        await delay(3000);
        continue;
      }
      hasMore = false;
    }
  }

  return allProducts;
}

async function fetchOpenBoxOffersForSku(apiKey, sku) {
  const url = `https://api.bestbuy.com/beta/products/${encodeURIComponent(String(sku))}/openBox?apiKey=${apiKey}`;

  try {
    const data = await apiFetch(url);
    const results = data.results || [];
    return results.flatMap(result => result.offers || []);
  } catch (e) {
    if (!e.message.includes('403') && !e.message.includes('404')) {
      console.log(`    Open Box lookup failed for SKU ${sku}: ${e.message}`);
    }
    return [];
  }
}

function isRelevantComputerProduct(product) {
  const text = [
    product.name,
    product.shortDescription,
    ...(product.categoryPath || []).map(category => category.name),
  ].filter(Boolean).join(' ');

  return Boolean(detectCategory(text));
}

async function fetchOpenBoxDealsBySearch(apiKey, searchTerms, existingDealIds) {
  const deals = [];
  const checkedSkus = new Set();

  console.log('Fetching supplemental Open Box items by product search...');

  for (const term of searchTerms) {
    const products = await fetchProductsBySearch(apiKey, term);

    for (const product of products) {
      const sku = String(product.sku || '');
      if (!sku || checkedSkus.has(sku) || !isRelevantComputerProduct(product)) continue;
      checkedSkus.add(sku);

      const offers = await fetchOpenBoxOffersForSku(apiKey, sku);
      for (const offer of offers) {
        const deal = normalizeOffer(product, offer);
        if (existingDealIds.has(deal.id)) continue;
        existingDealIds.add(deal.id);
        deals.push(deal);
      }

      await delay(150);
    }

    console.log(`    "${term}" added ${deals.length} supplemental Open Box deals so far`);
    await delay(1000);
  }

  return deals;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export async function fetchDeals(apiKey, env) {
  const cacheTtl = parseInt(env.CACHE_TTL_SECONDS || '3600', 10) * 1000;

  // Check KV cache
  const cached = await env.DEAL_CACHE.get('bestbuy', { type: 'json' });
  if (cached && (Date.now() - cached.timestamp) < cacheTtl) {
    console.log(`Using cached Best Buy data (${Math.round((Date.now() - cached.timestamp) / 1000 / 60)}m old)`);
    return cached.deals;
  }

  console.log('Fetching fresh Best Buy Open Box and Clearance data...');

  // Validate API key
  try {
    const testUrl = `https://api.bestbuy.com/v1/products(sku=6593548)?apiKey=${apiKey}&format=json&show=sku`;
    await apiFetch(testUrl);
    console.log('API key valid');
  } catch (e) {
    throw new Error('Invalid API key. Get a free key at https://developer.bestbuy.com/');
  }

  const categories = Object.keys(CATEGORY_IDS);
  let allDeals = [];

  // Fetch Open Box items by category
  console.log('Fetching Open Box items...');
  for (const categoryKey of categories) {
    const categoryId = CATEGORY_IDS[categoryKey];
    if (!categoryId) continue;

    const offers = await fetchCategoryOffers(apiKey, categoryId, categoryKey);

    for (const product of offers) {
      const productOffers = product.offers || [];

      if (productOffers.length === 0) {
        allDeals.push(normalizeOffer(product));
      } else {
        for (const offer of productOffers) {
          allDeals.push(normalizeOffer(product, offer));
        }
      }
    }

    await delay(2000);
  }

  // Supplemental Open Box by search
  const seenDealIds = new Set(allDeals.map(deal => deal.id));
  const supplementalOpenBoxDeals = await fetchOpenBoxDealsBySearch(apiKey, OPEN_BOX_SEARCH_TERMS, seenDealIds);
  allDeals.push(...supplementalOpenBoxDeals);

  // Fetch Clearance items by category
  console.log('Fetching Clearance items...');
  for (const categoryKey of categories) {
    const categoryId = CATEGORY_IDS[categoryKey];
    if (!categoryId) continue;

    const clearanceProducts = await fetchClearanceProducts(apiKey, categoryId, categoryKey);

    for (const product of clearanceProducts) {
      if (!product.onlineAvailability && !product.inStoreAvailability) continue;
      allDeals.push(normalizeClearanceProduct(product));
    }

    await delay(2000);
  }

  // Fetch deals by search (multi-brand coverage)
  console.log('Fetching deals by search (multi-brand coverage)...');
  const searchTerms = ['laptop', 'notebook', 'chromebook'];
  const seenSkus = new Set(allDeals.map(d => d.sku));

  for (const term of searchTerms) {
    try {
      const searchProducts = await fetchDealsBySearch(apiKey, term, 'clearance');

      for (const product of searchProducts) {
        if (seenSkus.has(String(product.sku))) continue;
        seenSkus.add(String(product.sku));

        const savings = product.percentSavings || 0;
        if (savings >= 5) {
          if (!product.onlineAvailability && !product.inStoreAvailability) continue;
          allDeals.push(normalizeClearanceProduct(product));
        }
      }

      await delay(2000);
    } catch (e) {
      console.log(`  Search for "${term}" failed: ${e.message}`);
    }
  }

  console.log(`Total Best Buy deals: ${allDeals.length} (Open Box + Clearance + Search)`);

  // Write to KV cache (auto-expire after 1 hour)
  await env.DEAL_CACHE.put(
    'bestbuy',
    JSON.stringify({ timestamp: Date.now(), deals: allDeals }),
    { expirationTtl: 3600 }
  );

  return allDeals;
}
