const { validate, CONDITIONS, headers, retry } = require('./store-core');
const FULFILLMENT_ENDPOINT = 'https://www.bestbuy.com/gateway/graphql/fulfillment';

function fulfillmentUrl({ sku, zipCode, condition, storeId }) {
  validate({ sku, zipCode, condition });
  if (storeId && !/^\d+$/.test(String(storeId))) throw new Error('Invalid store ID');
  const input = { sku: String(sku), condition: `OPEN_BOX_${CONDITIONS[condition].toUpperCase()}`,
    shipping: { destinationZipCode: zipCode } };
  if (storeId) input.inStorePickup = { storeId: String(storeId), searchNearby: true, showNearbyLocations: true };
  const url = new URL(FULFILLMENT_ENDPOINT);
  url.searchParams.set('variables', JSON.stringify({ fulfillmentOptionsInput: input }));
  return url;
}

function parseFulfillment(data, options) {
  const expected = `OPEN_BOX_${CONDITIONS[options.condition].toUpperCase()}`;
  const f = data?.data?.fulfillmentOptions;
  const button = f?.buttonStates?.find(b => String(b.skuId) === String(options.sku) && b.condition === expected);
  const shipping = f?.shippingDetails?.find(s => String(s.sku) === String(options.sku) && s.destinationZipCode === options.zipCode);
  const availability = shipping?.shippingAvailability?.find(a => a.condition === expected);
  if (data?.errors?.length || !button || typeof availability?.shippingEligible !== 'boolean') {
    throw new Error('Fulfillment response did not verify the requested SKU, condition and shipping ZIP');
  }
  const stores = [], uncertainStores = [], seen = new Set();
  const add = (store, entries, distance = null) => {
    const a = entries?.find(a => a.condition === expected);
    if (!store?.storeId || !a) throw new Error('Fulfillment pickup response is incomplete');
    const id = String(store.storeId);
    if (seen.has(id)) return;
    seen.add(id);
    const details = { id, name: store.name, city: store.city, zipCode: store.zip, distance };
    if (a.pickupEligible === true && Number(a.quantity) > 0) {
      stores.push({ ...details, quantity: Number(a.quantity), pickupDate: a.minDate });
    } else if (a.instoreInventoryAvailable === true) {
      uncertainStores.push({ ...details, reason: 'In-store inventory reported, but pickup quantity is unverified' });
    }
  };
  const pickup = f.ispuDetails?.find(s => String(s.sku) === String(options.sku));
  if (options.storeId) {
    if (!pickup || String(pickup.store?.storeId) !== String(options.storeId)) throw new Error('Fulfillment returned a different pickup store');
    add(pickup.store, pickup.ispuAvailability);
    for (const nearby of pickup.nearbyLocations || []) add(nearby.store, nearby.availability, nearby.distance);
  }
  return { stores, uncertainStores, buttonState: button.buttonState,
    shipping: { available: availability.shippingEligible, zipCode: options.zipCode },
    pickupAnchorStoreId: options.storeId || null };
}

async function nearestStore(zipCode, apiKey, request = fetch) {
  if (!/^\d{5}$/.test(zipCode)) throw new Error('ZIP must contain 5 digits');
  if (!apiKey) throw new Error('BESTBUY_API_KEY is required to locate nearby stores');
  const url = new URL(`https://api.bestbuy.com/v1/stores(area(${zipCode},50))`);
  url.search = new URLSearchParams({ apiKey, format: 'json', show: 'storeId,name,storeType,distance', pageSize: '100' }).toString();
  let r;
  try { r = await request(url, { redirect: 'manual', signal: AbortSignal.timeout(15000) }); }
  catch (error) { throw new Error(`Nearby-store API request failed (${error.name}${/Illegal invocation/i.test(error.message) ? ': illegal invocation' : ''})`); }
  if (!r.ok) throw new Error(`Nearby-store API HTTP ${r.status}`);
  let data;
  try { data = await r.json(); } catch { throw new Error('Invalid nearby-store API JSON'); }
  if (!Array.isArray(data.stores)) throw new Error('Invalid nearby-store API response');
  return data.stores.filter(s => s.storeType === 'Big Box' || s.storeType === 'Outlet Center')
    .sort((a,b) => a.distance - b.distance)[0]?.storeId || null;
}

async function fetchFulfillment(options, apiKey, request = fetch) {
  validate(options);
  // storeId null means shipping only: the relay has no API key to look one up.
  const storeId = options.storeId !== undefined ? options.storeId
    : await retry(() => nearestStore(options.zipCode, apiKey, request), { retries: 1 });
  const query = { ...options, storeId };
  return retry(async () => {
    let response;
    try { response = await request(fulfillmentUrl(query), { headers: headers(options.sku),
      redirect: 'manual', signal: AbortSignal.timeout(15000) }); }
    catch (error) { throw new Error(`Fulfillment API request failed (${error.name}: ${String(error.message).replace(/https?:\/\/\S+/g, '[URL]')})`); }
    if (!response.ok) throw new Error(`Fulfillment API HTTP ${response.status}`);
    return parseFulfillment(await response.json(), query);
  }, { retries: options.retries ?? 1, log: options.log });
}
module.exports = { fulfillmentUrl, parseFulfillment, nearestStore, fetchFulfillment };
