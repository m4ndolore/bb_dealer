import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { products, stores, scheduledRefresh } from '../src/cloud.js';
function environment() {
  const values = new Map(); const writes=[];
  return { BESTBUY_API_KEY:'test-only', DEFAULT_ZIP:'96813', SCHEDULED_STORE_LIMIT:'0', RELAY_URL:'https://relay.test', RELAY_SECRET:'s'.repeat(32), writes,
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
function relayFetch(t, relayBody, calls = []) {
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const u=new URL(url); calls.push({url:u,init});
    if (u.hostname==='api.bestbuy.com') return Response.json({stores:[{storeId:763,storeType:'Big Box',distance:3}]});
    return Response.json(relayBody);
  });
  return calls;
}
const relayBody={stores:[{id:'763',name:'Honolulu',quantity:1}],uncertainStores:[],shipping:{available:false,zipCode:'96813'}};
test('stock checks go through the relay with the secret and nearest store, and are cached',async t=>{
  const env=environment();const calls=relayFetch(t,relayBody);
  const options={sku:'6602752',zipCode:'96813',condition:'0'};
  const first=await stores(options,env);const second=await stores(options,env);
  assert.equal(first.status,'ok');assert.equal(first.method,'relay');assert.equal(first.stores[0].name,'Honolulu');
  assert.equal(second.cached,true);assert.equal(calls.length,2);
  const relay=calls.find(c=>c.url.hostname==='relay.test');
  assert.equal(relay.url.pathname,'/fulfillment');assert.equal(relay.url.searchParams.get('storeId'),'763');
  assert.equal(relay.init.headers['x-relay-secret'],env.RELAY_SECRET);assert.equal(relay.init.redirect,'manual');
  assert.equal(env.writes[0].options.expirationTtl,300);
});
test('relay errors and mismatched ZIPs are errors, never sold out',async t=>{
  const env=environment();relayFetch(t,{...relayBody,shipping:{available:false,zipCode:'10001'}});
  const result=await stores({sku:'6602752',zipCode:'96813',condition:'0'},env);
  assert.equal(result.status,'error');assert.match(result.diagnostics.relay,/unrecognized/);
});
test('missing relay configuration reports an error without calling upstream',async t=>{
  const env=environment();delete env.RELAY_URL;t.mock.method(globalThis,'fetch',()=>{throw new Error('unexpected fetch')});
  const result=await stores({sku:'6602752',zipCode:'96813',condition:'0'},env);
  assert.equal(result.status,'error');assert.match(result.error,/not configured/);
});
test('invalid ZIP never launches an upstream request',async t=>{
  const env=environment();t.mock.method(globalThis,'fetch',()=>{throw new Error('unexpected fetch')});
  const result=await worker.fetch(new Request('https://test/api/openbox-stores/6602752?zip=bad'),env);assert.equal(result.status,400);
});
test('cached upstream errors remain HTTP 502, never sold out',async()=>{
  const env=environment();await env.DEAL_CACHE.put('cloud:v3:stores:6602752:96813:0',JSON.stringify({status:'error',error:'unverified',stores:[]}));
  const response=await worker.fetch(new Request('https://test/api/openbox-stores/6602752?zip=96813'),env);assert.equal(response.status,502);assert.equal((await response.json()).error,'unverified');
});
test('scheduled refresh writes listings and run status without local services',async t=>{
  const env=environment();t.mock.method(globalThis,'fetch',async()=>listingResponse());
  const result=await scheduledRefresh(env);assert.equal(result.status,'ok');assert.equal(result.offerCount,1);assert.equal((await env.DEAL_CACHE.get('cloud:v1:schedule')).status,'ok');
});
