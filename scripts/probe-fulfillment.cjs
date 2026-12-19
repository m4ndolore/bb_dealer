// Read-only diagnostic. No cart operations, cookies, or account credentials.
const query = `query AvailabilityProbe($skuId: String!, $openBoxCondition: Int, $fulfillmentInput: ProductFulfillmentInput!) {
  productBySkuId(skuId: $skuId, openBoxCondition: $openBoxCondition) {
    fulfillmentOptions(input: $fulfillmentInput) {
      buttonStates { buttonState condition }
      shippingDetails { sku shippingAvailability { condition shippingEligible } }
      ispuDetails { sku store { storeId name zip } ispuAvailability { condition pickupEligible instoreInventoryAvailable quantity } nearbyLocations { store { storeId name zip } availability { quantity fulfillmentType } } }
    }
  }
}`;
(async()=>{
const variables={skuId:'6397846',openBoxCondition:2,fulfillmentInput:{shipping:{destinationZipCode:'96813'},inStorePickup:{storeId:'763',searchNearby:true,showNearbyLocations:true},profileCode:'CORE',buttonState:{context:'PDP',destinationZipCode:'96813',storeId:'763'}}};
const har=JSON.parse(require('fs').readFileSync('cache/bestbuy-safari.har','utf8'));
const entry=har.log.entries.find(e=>e.request.url==='https://www.bestbuy.com/gateway/graphql' && e.request.headers.some(h=>h.name.toLowerCase()==='x-client-id'));
const clientHeader=entry?.request.headers.find(h=>h.name.toLowerCase()==='x-client-id')?.value;
const extraHeaders=clientHeader?{'x-client-id':clientHeader,'x-requested-for-operation-name':'AvailabilityProbe'}:{};
try {
const r=await fetch('https://www.bestbuy.com/gateway/graphql',{method:'POST',headers:{...extraHeaders,'Content-Type':'application/json',Accept:'application/json','User-Agent':'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15',Origin:'https://www.bestbuy.com',Referer:'https://www.bestbuy.com/site/6397846.p?skuId=6397846'},body:JSON.stringify({operationName:'AvailabilityProbe',query,variables}),signal:AbortSignal.timeout(20000)});
console.log('GraphQL HTTP',r.status);const text=await r.text();require('fs').writeFileSync('cache/graphql-probe.json',text);try{const d=JSON.parse(text);console.log(JSON.stringify({data:d.data,errors:d.errors?.map(e=>({message:e.message,code:e.extensions?.code}))},null,2));}catch{console.log('Non-JSON response; bytes',text.length)}
}catch(e){console.log(e.name,e.message,e.cause?.code);process.exitCode=1}
})();
