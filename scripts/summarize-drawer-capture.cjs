const fs = require('node:fs');
const dir = '/tmp/bestbuy-drawer-capture';
const shape = (x, depth = 0) => depth > 8 ? typeof x : Array.isArray(x) ? x.slice(0,1).map(v=>shape(v,depth+1)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k,v])=>[k,shape(v,depth+1)])) : typeof x;
for (const file of fs.readdirSync(dir)) {
  const { request, response } = JSON.parse(fs.readFileSync(`${dir}/${file}`));
  if (!/fulfillment|storeAvailability/.test(request.path)) continue;
  const body = JSON.parse(request.body || '{}');
  const params = request.url ? new URL(request.url).searchParams : new URLSearchParams();
  const variables = JSON.parse(params.get('variables') || '{}');
  const f = response.data?.fulfillmentOptions;
  console.log(JSON.stringify({ file, path: request.path, operation: body.operationName || params.get('operationName'),
    params: [...params.keys()], variableSchema: shape(variables),
    buttons: f?.buttonStates?.map(({ skuId, condition, buttonState }) => ({ skuId, condition, buttonState })),
    pickup: f?.ispuDetails?.map(({sku,store,ispuAvailability}) => ({sku,store,
      availability:ispuAvailability.map(({condition,quantity,pickupEligible})=>({condition,quantity,pickupEligible}))})),
    shipping: f?.shippingDetails?.map(({sku,destinationZipCode,shippingAvailability})=>({sku,destinationZipCode,
      availability:shippingAvailability.map(({condition,shippingEligible})=>({condition,shippingEligible}))}))
  }, null, 2));
}
