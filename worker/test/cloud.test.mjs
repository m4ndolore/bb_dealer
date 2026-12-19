import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { products, stores, scheduledRefresh } from '../src/cloud.js';
function environment() {
  const values = new Map(); const writes=[];
  return { BESTBUY_API_KEY:'test-only', DEFAULT_ZIP:'96813', SCHEDULED_STORE_LIMIT:'0', MYBROWSER:{}, writes,
    ASSETS:{fetch:async()=>new Response('<html>finder</html>',{headers:{'Content-Type':'text/html'}})},
    DEAL_CACHE:{ get:async key=>values.get(key) || null, put:async(key,value,options)=>{values.set(key,JSON.parse(value));writes.push({key,options});} } };
}
const product={sku:'6602752',names:{title:'Apple MacBook Pro 16-inch M4 Pro 24GB Memory 512GB SSD'},prices:{regular:2499},offers:[{condition:'fair',prices:{current:1699,regular:2499},inStoreAvailability:true}]};
function listingResponse(){return Response.json({metadata:{page:{total:1}},results:[product]})}
test('serves same-origin assets and rejects unsupported methods',async()=>{
  const env=environment();assert.match(await (await worker.fetch(new Request('https://test/'),env)).text(),/finder/);
  assert.equal((await worker.fetch(new Request('https://test/api/products',{method:'POST'}),env)).status,405);
});
test('fresh listing is cached and normalized without credential-bearing links',async t=>{
  const env=environment();let requests=0;t.mock.method(globalThis,'fetch',async()=>{requests++;return listingResponse()});
  const first=await products(env);const second=await products(env);
  assert.equal(first.offerCount,1);assert.equal(first.products[0].ram,24);assert.equal(second.cached,true);assert.equal(requests,1);
  assert.ok(!JSON.stringify(first).includes('test-only'));
});
test('expired listings remain available with a stale indicator',async t=>{
  const generatedAt=Date.now()-13*60*60*1000;const env=environment();await env.DEAL_CACHE.put('cloud:v1:macbooks',JSON.stringify({generatedAt,products:[product]}));
  t.mock.method(globalThis,'fetch',async()=>{throw Object.assign(new Error('unavailable'),{permanent:true})});
  const result=await products(env);assert.equal(result.stale,true);assert.equal(result.products.length,1);assert.equal(result.generatedAt,generatedAt);
});
test('scheduled quota failures retain stale listings and the exact upstream error',async t=>{
  const generatedAt=Date.now()-13*60*60*1000;const env=environment();await env.DEAL_CACHE.put('cloud:v1:macbooks',JSON.stringify({generatedAt,products:[product]}));
  const message='The provided API Key has reached the daily limit allotted to it.';
  t.mock.method(globalThis,'fetch',async()=>Response.json({errorMessage:message},{status:403}));
  const status=await scheduledRefresh(env);const listing=await env.DEAL_CACHE.get('cloud:v1:macbooks');
  assert.equal(status.status,'error');assert.match(status.error,/daily limit/);
  assert.equal(listing.stale,true);assert.match(listing.errors[0].error,/daily limit/);
});
test('valid direct pickup results are cached per SKU ZIP and condition',async t=>{
  const env=environment();delete env.BESTBUY_API_KEY;let requests=0;t.mock.method(globalThis,'fetch',async()=>{requests++;return Response.json({buttonState:[{skuId:'6602752',condition:'0',buttonState:'CHECK_STORES'}],ispu:{locations:[{id:'1',name:'Honolulu'}],items:[{sku:'6602752',locations:[{locationId:'1',availability:{availablePickupQuantity:1}}]}]}})});
  const options={sku:'6602752',zipCode:'96813',condition:'0'};
  assert.equal((await stores(options,env)).stores[0].name,'Honolulu');assert.equal((await stores(options,env)).cached,true);assert.equal(requests,1);
  assert.equal(env.writes[0].options.expirationTtl,300);
});
test('invalid ZIP never launches an upstream request',async t=>{
  const env=environment();t.mock.method(globalThis,'fetch',()=>{throw new Error('unexpected fetch')});
  const result=await worker.fetch(new Request('https://test/api/openbox-stores/6602752?zip=bad'),env);assert.equal(result.status,400);
});
test('cloud fulfillment uses edge-compatible redirects and preserves shipping-only availability',async t=>{
  const env=environment();let requests=0;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(init.redirect,'manual');requests++;
    if (new URL(url).hostname==='api.bestbuy.com') return Response.json({stores:[{storeId:763,storeType:'Big Box',distance:3}]});
    return Response.json({data:{fulfillmentOptions:{
      buttonStates:[{skuId:'6397846',condition:'OPEN_BOX_EXCELLENT',buttonState:'ADD_TO_CART'}],
      shippingDetails:[{sku:'6397846',destinationZipCode:'96801',shippingAvailability:[{condition:'OPEN_BOX_EXCELLENT',shippingEligible:true}]}],
      ispuDetails:[{sku:'6397846',store:{storeId:'763',name:'Honolulu'},ispuAvailability:[{condition:'OPEN_BOX_EXCELLENT',quantity:null,instoreInventoryAvailable:false}]}]
    }}});
  });
  const result=await stores({sku:'6397846',zipCode:'96801',condition:'2'},env);
  assert.equal(result.method,'fulfillment');assert.equal(result.shipping.available,true);assert.equal(result.stores.length,0);assert.equal(requests,2);
});
test('cached upstream errors remain HTTP 502, never sold out',async()=>{
  const env=environment();await env.DEAL_CACHE.put('cloud:v3:stores:6602752:96813:0',JSON.stringify({status:'error',error:'unverified',stores:[]}));
  const response=await worker.fetch(new Request('https://test/api/openbox-stores/6602752?zip=96813'),env);assert.equal(response.status,502);assert.equal((await response.json()).error,'unverified');
});
test('scheduled refresh writes listings and run status without local services',async t=>{
  const env=environment();t.mock.method(globalThis,'fetch',async()=>listingResponse());
  const result=await scheduledRefresh(env);assert.equal(result.status,'ok');assert.equal(result.offerCount,1);assert.equal((await env.DEAL_CACHE.get('cloud:v1:schedule')).status,'ok');
});
