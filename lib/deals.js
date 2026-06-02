/**
 * Aggregates deals from all sources
 */

const bestbuyAdapter = require('../adapters/bestbuy');
const aafesAdapter = require('../adapters/aafes');
const microcenterAdapter = require('../adapters/microcenter');
const cache = require('./cache');

const ADAPTERS = {
  bestbuy: bestbuyAdapter,
  aafes: aafesAdapter,
  microcenter: microcenterAdapter
};

async function fetchAllDeals(config = {}) {
  const { sources = ['bestbuy'], forceRefresh = false, apiKeys = {} } = config;

  const results = {
    deals: [],
    errors: [],
    sources: {},
    generatedAt: null
  };

  for (const source of sources) {
    const adapter = ADAPTERS[source];
    if (!adapter) {
      results.errors.push({ source, error: `Unknown source: ${source}` });
      continue;
    }

    try {
      const startTime = Date.now();
      const deals = await adapter.fetchDeals(apiKeys[source], { forceRefresh });
      const duration = Date.now() - startTime;
      const sourceCache = cache.read(source);
      const timestamp = sourceCache?.timestamp || Date.now();

      results.deals.push(...deals);
      results.sources[source] = {
        count: deals.length,
        duration,
        success: true,
        timestamp
      };
      results.generatedAt = Math.max(results.generatedAt || 0, timestamp);
    } catch (e) {
      const stale = cache.read(source);
      const staleDeals = stale?.deals || [];
      if (forceRefresh && staleDeals.length > 0) {
        results.deals.push(...staleDeals);
        results.errors.push({
          source,
          error: `${e.message} - showing stale cache from ${Math.round(stale.age / 1000 / 60)}m ago`
        });
        results.sources[source] = {
          count: staleDeals.length,
          error: e.message,
          success: false,
          stale: true,
          timestamp: stale.timestamp
        };
        results.generatedAt = Math.max(results.generatedAt || 0, stale.timestamp);
        continue;
      }

      results.errors.push({ source, error: e.message });
      results.sources[source] = {
        count: 0,
        error: e.message,
        success: false
      };
    }
  }

  results.deals.sort((a, b) => b.discount - a.discount);
  results.generatedAt = results.generatedAt || Date.now();

  return results;
}

function filterDeals(deals, filters = {}) {
  return deals.filter(deal => {
    if (filters.category && deal.category !== filters.category) return false;
    if (filters.source && deal.source !== filters.source) return false;
    if (filters.minDiscount && deal.discount < filters.minDiscount) return false;
    if (filters.condition && deal.condition !== filters.condition) return false;
    if (filters.availability && deal.availability !== filters.availability) return false;
    return true;
  });
}

module.exports = {
  fetchAllDeals,
  filterDeals,
  ADAPTERS
};
