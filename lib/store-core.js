const ENDPOINT = 'https://www.bestbuy.com/productfulfillment/c/api/2.0/storeAvailability';
const CONDITIONS = { '0': 'fair', '1': 'good', '2': 'excellent' };
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function validate({ sku, zipCode, condition = '0' }) {
  if (!/^\d{6,10}$/.test(String(sku))) throw new Error('SKU must contain 6–10 digits');
  if (!/^\d{5}$/.test(String(zipCode))) throw new Error('ZIP must contain 5 digits');
  if (!Object.hasOwn(CONDITIONS, condition)) throw new Error('Condition must be 0=fair, 1=good, or 2=excellent');
}
function payload({ sku, zipCode, condition }) {
  return { locationId: '', zipCode, showOnShelf: true, lookupInStoreQuantity: true,
    consolidated: false, items: [{ sku: String(sku), condition: String(condition), quantity: 1 }],
    onlyBestBuyLocations: true, pickupTypes: ['UPS_ACCESS_POINT','FEDEX_HAL'],
    showInStore: true, showOnlyOnShelf: false, xboxAllAccess: false };
}
function headers(sku) {
  return { 'User-Agent': UA, Accept: 'application/json', 'Accept-Language': 'en-US,en;q=0.9',
    'Content-Type': 'application/json', Origin: 'https://www.bestbuy.com',
    Referer: `https://www.bestbuy.com/site/${sku}.p?skuId=${sku}`,
    'sec-ch-ua': '"Chromium";v="143", "Google Chrome";v="143", "Not_A Brand";v="99"',
    'sec-ch-ua-mobile': '?0', 'sec-ch-ua-platform': '"macOS"' };
}
function parseResponse(data, sku, condition) {
  const item = data?.ispu?.items?.find(i => String(i.sku) === String(sku));
  if (!item || !Array.isArray(item.locations) || !Array.isArray(data.ispu.locations)) {
    throw new Error('Unrecognized storeAvailability response; availability could not be verified');
  }
  const button = data.buttonState?.find(b => String(b.skuId) === String(sku));
  // A 200 response with a null condition and no locations does not establish
  // open-box availability. Observed even for active public Open Box offers.
  if (button?.condition == null) {
    throw new Error('Best Buy did not identify the open-box condition; availability is unverified');
  }
  if (button?.condition != null && String(button.condition) !== String(condition) && String(button.condition).toLowerCase() !== CONDITIONS[condition]) {
    throw new Error('Best Buy returned a different condition; availability is unverified');
  }
  const details = new Map(data.ispu.locations.map(s => [String(s.id), s]));
  const stores = item.locations.filter(l => Number(l.availability?.availablePickupQuantity) > 0).map(l => {
    const s = details.get(String(l.locationId)) || { id: l.locationId };
    return { id: s.id, name: s.name || `Store ${s.id}`, address: s.address, city: s.city,
      state: s.state, zipCode: s.zipCode, phone: s.phone, distance: s.distance,
      quantity: Number(l.availability.availablePickupQuantity), pickupDate: l.availability.minDate };
  });
  return { stores, buttonState: button?.buttonState };
}
async function retry(fn, { retries = 2, log = () => {}, delay = sleep } = {}) {
  for (let attempt = 0; ; attempt++) {
    try { return await fn(); } catch (error) {
      if (attempt >= retries || error.permanent) throw error;
      const ms = 1000 * 2 ** attempt;
      log(`Attempt ${attempt + 1} failed: ${error.message}; retrying in ${ms}ms`);
      await delay(ms, error);
    }
  }
}
module.exports = { ENDPOINT, CONDITIONS, UA, sleep, validate, payload, headers, parseResponse, retry };
