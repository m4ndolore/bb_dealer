/**
 * AAFES adapter for CF Workers using Browser Run (Playwright)
 *
 * Navigates to shopmyexchange.com pages and intercepts Frontastic/Monetate
 * API responses to collect product data. Requires Browser Run binding.
 */

import { launch } from '@cloudflare/playwright';
import { createDeal } from './normalize.js';
import { detectCategory } from './categories.js';

const SOURCE = 'aafes';
const BASE_URL = 'https://www.shopmyexchange.com';

// Pages to navigate for product data
const PAGES = [
  { name: 'homepage', url: `${BASE_URL}/` },
  { name: 'electronics', url: `${BASE_URL}/browse/electronics/_/N-111348` },
  { name: 'computers', url: `${BASE_URL}/browse/computers/_/N-105467` },
];

// ---------------------------------------------------------------------------
// Normalization helpers (ported from adapters/aafes.js)
// ---------------------------------------------------------------------------

function parseNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function buildUrl(pathOrUrl) {
  if (!pathOrUrl) return '';
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${BASE_URL}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

function firstNumber(...values) {
  for (const value of values) {
    const parsed = parseNumber(value);
    if (parsed !== null) return parsed;
  }
  return null;
}

function expandFrontasticRecord(record) {
  const variants = Array.isArray(record.variants) && record.variants.length > 0
    ? record.variants
    : [null];

  return variants.map(variant => ({
    type: 'frontastic',
    item: { record, variant },
  }));
}

function normalizeFrontasticItem({ record, variant }) {
  const titleParts = [record.displayName, variant?.displayName]
    .map(value => (value || '').trim())
    .filter(Boolean);
  const title = titleParts.length > 0 ? titleParts.join(' - ') : 'Untitled';
  const brand = Array.isArray(record.brands) ? record.brands.join(', ') : (record.brands ?? '');

  const listPrice = firstNumber(variant?.listPrice, variant?.msrp);
  const salePrice = firstNumber(variant?.activePrice, variant?.salePrice, variant?.listPrice);
  const originalPrice = listPrice ?? salePrice ?? 0;
  const currentPrice = salePrice ?? listPrice ?? 0;

  const productId = record.productId ?? record.repositoryId ?? record.recordId;
  const skuId = variant?.skuId ?? productId;
  const image = variant?.mediumImage && !variant.mediumImage.includes('undefined')
    ? variant.mediumImage
    : (record.mediumImage && !record.mediumImage.includes('undefined') ? record.mediumImage : '');
  const productUrl = buildUrl(variant?.pdpURL ?? record.relativeUrl);

  return createDeal({
    id: `aafes-${productId}-${skuId}`,
    source: SOURCE,
    category: detectCategory(`${title} ${(record.parentCategories || []).join(' ')}`),
    name: title,
    brand,
    originalPrice,
    currentPrice,
    condition: 'new',
    availability: record.stockStatus === false || record.displaySoldOut || variant?.stockStatus === false
      ? 'sold-out'
      : 'online',
    url: productUrl,
    image,
    sku: skuId,
  });
}

function normalizeMonetateItem(item) {
  const title = item.title ?? 'Untitled';
  const brand = item.brand ?? '';

  const price = parseNumber(item.price);
  const salePrice = parseNumber(item.salePrice ?? item.saleprice);
  const originalPrice = price ?? 0;
  const currentPrice = salePrice ?? price ?? 0;

  const fullUrl = buildUrl(item.link);
  const id = item.id ?? item.itemGroupId ?? item.recSetId ?? `unknown-${Date.now()}-${Math.random()}`;

  return createDeal({
    id: `aafes-${id}`,
    source: SOURCE,
    category: detectCategory(title),
    name: title,
    brand,
    originalPrice,
    currentPrice,
    condition: 'new',
    availability: 'online',
    url: fullUrl || '',
    image: item.imageLink || '',
  });
}

function normalizeItem(sourceItem) {
  if (sourceItem.type === 'frontastic') {
    return normalizeFrontasticItem(sourceItem.item);
  }
  return normalizeMonetateItem(sourceItem.item ?? sourceItem);
}

function getSourceItemId(sourceItem) {
  if (sourceItem.type === 'frontastic') {
    const { record, variant } = sourceItem.item;
    const productId = record.productId ?? record.repositoryId ?? record.recordId;
    const skuId = variant?.skuId ?? productId;
    return `${productId}-${skuId}`;
  }
  const item = sourceItem.item ?? sourceItem;
  return item.id ?? item.itemGroupId ?? item.recSetId;
}

// ---------------------------------------------------------------------------
// Browser-based fetching via CF Browser Run
// ---------------------------------------------------------------------------

async function fetchWithBrowser(env) {
  console.log('AAFES: launching Browser Run...');

  const browser = await launch(env.BROWSER);
  const page = await browser.newPage();

  const allItems = [];
  const allRecords = [];

  // Intercept Frontastic and Monetate API responses
  page.on('response', async (response) => {
    const url = response.url();

    if (url.includes('/frontastic/action/product/searchProductsWithFacilityPricing')) {
      try {
        const json = await response.json();
        const records = json?.records ?? [];
        if (records.length > 0) {
          console.log(`  AAFES: intercepted ${records.length} Frontastic records`);
          allRecords.push(...records);
        }
      } catch {
        // ignore parse errors
      }
    } else if (url.includes('engine.monetate.net') && url.includes('/decide/')) {
      try {
        const json = await response.json();
        const responses = json?.data?.responses ?? [];
        for (const r of responses) {
          const actions = r.actions ?? [];
          for (const action of actions) {
            const items = action.items ?? [];
            if (items.length > 0) {
              console.log(`  AAFES: intercepted ${items.length} Monetate items`);
              allItems.push(...items);
            }
          }
        }
      } catch {
        // ignore parse errors
      }
    }
  });

  try {
    for (const p of PAGES) {
      console.log(`  AAFES: loading ${p.name}...`);
      try {
        await page.goto(p.url, {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        });
        // Wait for API calls to complete
        await page.waitForTimeout(5000);
      } catch (e) {
        console.log(`  AAFES: ${p.name} failed - ${e.message.slice(0, 80)}`);
      }
    }

    return [
      ...allItems.map(item => ({ type: 'monetate', item })),
      ...allRecords.flatMap(record => expandFrontasticRecord(record)),
    ];
  } finally {
    await page.close();
    await browser.close();
  }
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export async function fetchDeals(env) {
  const cacheTtl = parseInt(env.CACHE_TTL_SECONDS || '3600', 10) * 1000;

  // Check KV cache
  const cached = await env.DEAL_CACHE.get('aafes', { type: 'json' });
  if (cached && (Date.now() - cached.timestamp) < cacheTtl) {
    console.log(`Using cached AAFES data (${Math.round((Date.now() - cached.timestamp) / 1000 / 60)}m old)`);
    return cached.deals;
  }

  console.log('Fetching fresh AAFES data via Browser Run...');

  let items;
  try {
    items = await fetchWithBrowser(env);
  } catch (e) {
    console.log(`AAFES browser scrape failed: ${e.message}`);
    // Return stale cache if available
    if (cached?.deals?.length) {
      console.log(`  Returning stale AAFES cache with ${cached.deals.length} deals`);
      return cached.deals;
    }
    return [];
  }

  console.log(`  AAFES: total items intercepted: ${items.length}`);

  // Dedupe by ID
  const seen = new Set();
  const uniqueItems = items.filter(item => {
    const id = getSourceItemId(item);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });

  console.log(`  AAFES: unique items after dedupe: ${uniqueItems.length}`);

  const deals = uniqueItems.map(item => normalizeItem(item));

  console.log(`Total AAFES deals: ${deals.length}`);

  // Write to KV cache
  if (deals.length > 0) {
    await env.DEAL_CACHE.put(
      'aafes',
      JSON.stringify({ timestamp: Date.now(), deals }),
      { expirationTtl: 3600 }
    );
  }

  return deals;
}
