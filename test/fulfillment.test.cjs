const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFulfillment, fulfillmentUrl, fetchFulfillment } = require('../lib/fulfillment-availability');
const options = {sku:'6397846',zipCode:'96801',condition:'0',storeId:'763'};
function fixture() {
  return {data:{fulfillmentOptions:{buttonStates:[{skuId:options.sku,condition:'OPEN_BOX_FAIR',buttonState:'CHECK_STORES'}],
    shippingDetails:[{sku:options.sku,destinationZipCode:options.zipCode,shippingAvailability:[{condition:'OPEN_BOX_FAIR',shippingEligible:false}]}],
    ispuDetails:[{sku:options.sku,store:{storeId:'763',name:'Honolulu'},ispuAvailability:[{condition:'OPEN_BOX_FAIR',pickupEligible:true,quantity:'1'}],
      nearbyLocations:[{store:{storeId:'852',name:'Aiea'},availability:[{condition:'OPEN_BOX_FAIR',pickupEligible:true,instoreInventoryAvailable:true,quantity:null}]}]}]}}};
}
test('fulfillment distinguishes pickup, uncertain inventory, and shipping',()=>{
  const result=parseFulfillment(fixture(),options);
  assert.equal(result.stores[0].quantity,1);assert.equal(result.uncertainStores[0].id,'852');assert.equal(result.shipping.available,false);
});
test('fulfillment rejects wrong ZIP, condition, store and GraphQL partial errors',()=>{
  for (const change of [d=>d.data.fulfillmentOptions.shippingDetails[0].destinationZipCode='93245',
    d=>d.data.fulfillmentOptions.buttonStates[0].condition='NEW',d=>d.data.fulfillmentOptions.ispuDetails[0].store.storeId='1',d=>d.errors=[{}]]) {
    const data=fixture();change(data);assert.throws(()=>parseFulfillment(data,options));
  }
});
test('ZIP resolves a nearby store and uses cookie-free GET fulfillment',async()=>{
  const calls=[];
  const result=await fetchFulfillment({...options,storeId:undefined},'test-only',async(url,init)=>{
    calls.push(url);assert.equal(init.headers?.Cookie,undefined);assert.equal(init.redirect,'manual');
    return Response.json(calls.length===1?{stores:[{storeId:763,storeType:'Big Box',distance:3}]}:fixture());
  });
  assert.equal(result.stores[0].name,'Honolulu');
  const input=JSON.parse(calls[1].searchParams.get('variables')).fulfillmentOptionsInput;
  assert.equal(input.shipping.destinationZipCode,'96801');assert.equal(input.inStorePickup.storeId,'763');
  assert.equal(fulfillmentUrl(options).pathname,'/gateway/graphql/fulfillment');
});
