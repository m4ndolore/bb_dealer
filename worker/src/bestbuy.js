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
];

const MAX_CATEGORY_PAGES = 10;
const OPEN_BOX_SEARCH_MAX_PAGES = 2;
const OPEN_BOX_SEARCH_MAX_SKUS_PER_TERM = 60;
const OPEN_BOX_BATCH_SIZE = 100;
const DEFAULT_CACHE_TTL_SECONDS = 12 * 60 * 60;
const DEFAULT_CACHE_RETENTION_SECONDS = 48 * 60 * 60;
const MAX_CACHE_AGE_SECONDS = 72 * 60 * 60;

// ---------------------------------------------------------------------------
// Fetch helper — native fetch() replacing Node https.get
// ---------------------------------------------------------------------------

function getApiErrorMessage(body, status) {
  if (!body) return `HTTP ${status}`;
  if (typeof body === 'string') return body;

  const message = body.errorMessage
    || body.message
    || body.error?.message
    || body.errors?.[0]?.message;
  return message || `HTTP ${status}`;
}

function isRetryableApiError(status, message) {
  if (status === 429 || status >= 500) return true;
  if (status !== 403) return false;

  const normalized = message.toLowerCase();
  return normalized.includes('per second')
    || normalized.includes('rate limit')
    || normalized.includes('too many requests');
}

async function apiFetch(url) {
  const res = await fetch(url);
  if (!res.ok) {
    const contentType = res.headers.get('content-type') || '';
    let body;
    try {
      body = contentType.includes('json') ? await res.json() : await res.text();
    } catch {
      body = null;
    }

    const upstreamMessage = getApiErrorMessage(body, res.status);
    const error = new Error(`Best Buy API HTTP ${res.status}: ${upstreamMessage}`);
    error.status = res.status;
    error.retryable = isRetryableApiError(res.status, upstreamMessage);
    throw error;
  }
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

  while (hasMore && page <= MAX_CATEGORY_PAGES) {
    try {
      const url = `${baseUrl}&page=${page}`;
      const data = await apiFetch(url);

      retryCount = 0;

      if (data.results && data.results.length > 0) {
        const totalPages = Math.min(data.metadata?.page?.total || 1, MAX_CATEGORY_PAGES);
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
      if (e.retryable && retryCount < MAX_RETRIES) {
        retryCount++;
        console.log(`    Rate limited, waiting 3s... (retry ${retryCount}/${MAX_RETRIES})`);
        await delay(3000);
        continue;
      }
      throw e;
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

  while (hasMore && page <= MAX_CATEGORY_PAGES) {
    try {
      const url = `${baseUrl}&page=${page}`;
      const data = await apiFetch(url);

      retryCount = 0;

      if (data.products && data.products.length > 0) {
        const totalPages = Math.min(data.totalPages || 1, MAX_CATEGORY_PAGES);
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
      if (e.retryable && retryCount < MAX_RETRIES) {
        retryCount++;
        console.log(`    Rate limited, waiting 3s... (retry ${retryCount}/${MAX_RETRIES})`);
        await delay(3000);
        continue;
      }
      throw e;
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
      if (e.retryable && retryCount < MAX_RETRIES) {
        retryCount++;
        await delay(3000);
        continue;
      }
      throw e;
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
  const MAX_PAGES = OPEN_BOX_SEARCH_MAX_PAGES;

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
      if (e.retryable && retryCount < MAX_RETRIES) {
        retryCount++;
        await delay(3000);
        continue;
      }
      throw e;
    }
  }

  return allProducts;
}

export async function fetchOpenBoxProductsForSkus(apiKey, skus) {
  const products = [];

  for (let offset = 0; offset < skus.length; offset += OPEN_BOX_BATCH_SIZE) {
    const batch = skus.slice(offset, offset + OPEN_BOX_BATCH_SIZE);
    const filter = batch.map(sku => encodeURIComponent(String(sku))).join(',');
    const url = `https://api.bestbuy.com/beta/products/openBox(sku%20in(${filter}))?apiKey=${apiKey}`;
    const data = await apiFetch(url);
    products.push(...(data.results || []));
  }

  return products;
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
  const productsBySku = new Map();

  console.log('Fetching supplemental Open Box items by product search...');

  for (const term of searchTerms) {
    const products = await fetchProductsBySearch(apiKey, term);
    let addedForTerm = 0;

    for (const product of products) {
      const sku = String(product.sku || '');
      if (!sku || productsBySku.has(sku) || !isRelevantComputerProduct(product)) continue;
      productsBySku.set(sku, product);
      addedForTerm++;
      if (addedForTerm >= OPEN_BOX_SEARCH_MAX_SKUS_PER_TERM) break;
    }

    console.log(`    "${term}" added ${addedForTerm} Open Box candidates`);
    await delay(1000);
  }

  const openBoxProducts = await fetchOpenBoxProductsForSkus(apiKey, [...productsBySku.keys()]);
  for (const openBoxProduct of openBoxProducts) {
    const sku = String(openBoxProduct.sku || '');
    const product = {
      ...(productsBySku.get(sku) || {}),
      ...openBoxProduct,
    };

    for (const offer of openBoxProduct.offers || []) {
      const deal = normalizeOffer(product, offer);
      if (existingDealIds.has(deal.id)) continue;
      existingDealIds.add(deal.id);
      deals.push(deal);
    }
  }

  return deals;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

async function fetchFreshDeals(apiKey) {
  if (!apiKey) {
    throw new Error('Best Buy API key is not configured');
  }

  const testUrl = `https://api.bestbuy.com/v1/products(sku=6593548)?apiKey=${apiKey}&format=json&show=sku`;
  await apiFetch(testUrl);
  console.log('Best Buy API key accepted');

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
      throw e;
    }
  }

  console.log(`Total Best Buy deals: ${allDeals.length} (Open Box + Clearance + Search)`);

  return allDeals;
}

export async function fetchDealsResult(apiKey, env, { forceRefresh = false } = {}) {
  const cacheTtlSeconds = parseInt(
    env.BESTBUY_CACHE_TTL_SECONDS || String(DEFAULT_CACHE_TTL_SECONDS),
    10,
  );
  const cacheRetentionSeconds = Math.max(
    parseInt(env.BESTBUY_CACHE_RETENTION_SECONDS || String(DEFAULT_CACHE_RETENTION_SECONDS), 10),
    cacheTtlSeconds,
  );
  const storedCache = await env.DEAL_CACHE.get('bestbuy', { type: 'json' });
  const storedAgeMs = storedCache ? Math.max(0, Date.now() - storedCache.timestamp) : null;
  const cached = storedCache && Number.isFinite(storedAgeMs)
    && storedAgeMs < MAX_CACHE_AGE_SECONDS * 1000
    ? storedCache
    : null;
  const ageMs = cached ? storedAgeMs : null;
  const stale = cached
    ? ageMs >= cacheTtlSeconds * 1000 || Boolean(cached.lastRefreshError)
    : false;

  // HTTP requests only read the snapshot. The scheduled job owns routine refreshes,
  // preventing concurrent requests from multiplying upstream API usage.
  if (cached && !forceRefresh) {
    console.log(`Using ${stale ? 'stale ' : ''}cached Best Buy data (${Math.round(ageMs / 60000)}m old)`);
    return {
      deals: cached.deals,
      cached: true,
      stale,
      timestamp: cached.timestamp,
      ...(cached.lastRefreshError ? { upstreamError: cached.lastRefreshError } : {}),
    };
  }

  console.log('Fetching fresh Best Buy Open Box and Clearance data...');

  try {
    const deals = await fetchFreshDeals(apiKey);
    const timestamp = Date.now();
    await env.DEAL_CACHE.put(
      'bestbuy',
      JSON.stringify({ timestamp, deals }),
      { expirationTtl: Math.min(cacheRetentionSeconds, MAX_CACHE_AGE_SECONDS) },
    );

    return { deals, cached: false, stale: false, timestamp };
  } catch (error) {
    console.error(JSON.stringify({
      event: 'bestbuy_refresh_failed',
      error: error.message,
      staleCacheAvailable: Boolean(cached),
    }));

    if (!cached) throw error;

    const remainingPolicySeconds = Math.floor(MAX_CACHE_AGE_SECONDS - ageMs / 1000);
    const staleRetentionSeconds = Math.min(cacheRetentionSeconds, remainingPolicySeconds);
    if (staleRetentionSeconds >= 60) {
      try {
        await env.DEAL_CACHE.put(
          'bestbuy',
          JSON.stringify({
            ...cached,
            lastRefreshAttemptAt: Date.now(),
            lastRefreshError: error.message,
          }),
          { expirationTtl: staleRetentionSeconds },
        );
      } catch (cacheError) {
        console.error(JSON.stringify({
          event: 'bestbuy_stale_cache_extension_failed',
          error: cacheError.message,
        }));
      }
    }

    return {
      deals: cached.deals,
      cached: true,
      stale: true,
      timestamp: cached.timestamp,
      upstreamError: error.message,
    };
  }
}

export async function fetchDeals(apiKey, env, options) {
  const result = await fetchDealsResult(apiKey, env, options);
  return result.deals;
}
