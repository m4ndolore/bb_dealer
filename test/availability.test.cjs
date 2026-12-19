const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseResponse, validate, retry, lookupStores } = require('../lib/store-availability');
const fixture = () => ({ buttonState: [{ skuId:'6602752', condition:'0', buttonState:'CHECK_STORES' }],
  ispu: { locations: [{ id:'7', name:'Roseville', city:'Roseville', state:'MN' },{id:'8',name:'Other'}],
    items: [{sku:'6602752',locations:[{locationId:'7',availability:{availablePickupQuantity:2}},{locationId:'8',availability:{availablePickupQuantity:0}}]}] } });
test('only positive pickup stock is returned with matching store details', () => {
  const result = parseResponse(fixture(),'6602752','0');
  assert.equal(result.stores.length,1); assert.equal(result.stores[0].name,'Roseville'); assert.equal(result.stores[0].quantity,2);
});
test('unknown schema, wrong condition and null-condition sold-out are not empty stock', () => {
  assert.throws(() => parseResponse({},'6602752','0'), /Unrecognized/);
  assert.throws(() => parseResponse(fixture(),'6602752','3'), /different condition/);
  const data=fixture(); data.buttonState[0].condition=null;
  assert.throws(() => parseResponse(data,'6602752','0'), /unverified/);
  data.ispu.items[0].locations=[];
  assert.throws(() => parseResponse(data,'6602752','0'), /unverified/);
});
test('a recognized empty result is valid', () => {
  const data=fixture();data.ispu.items[0].locations=[];
  assert.deepEqual(parseResponse(data,'6602752','0').stores,[]);
});
test('ZIP and condition validation prevents malformed upstream requests', () => {
  assert.throws(() => validate({sku:'6602752',zipCode:'9681',condition:'0'}), /ZIP/);
  assert.throws(() => validate({sku:'6602752',zipCode:'96813',condition:'9'}), /Condition/);
});
test('retries transient errors with bounded exponential backoff', async () => {
  let attempts=0;const delays=[];
  assert.equal(await retry(async()=>{if(++attempts<3)throw new Error('transient');return 'ok'}, {retries:2,delay:async ms=>delays.push(ms)}),'ok');
  assert.deepEqual(delays,[1000,2000]);
});
test('permanent errors are not retried', async () => {
  let attempts=0;
  await assert.rejects(retry(async()=>{attempts++;throw Object.assign(new Error('bad request'),{permanent:true})}), /bad request/);
  assert.equal(attempts,1);
});
test('a failed direct lookup is reported as error with no nationwide request storm', async t => {
  let requests=0;
  t.mock.method(globalThis,'fetch',async()=>{requests++;return {ok:false,status:403}});
  const result=await lookupStores({sku:'6602752',zipCode:'96813',condition:'0',nationwide:true,mode:'direct',retries:0});
  assert.equal(result.status,'error'); assert.match(result.error,/403/); assert.equal(requests,1); assert.deepEqual(result.searchedZips,[]);
});
test('current Best Buy condition codes match captured site configuration', () => {
  const { CONDITIONS } = require('../lib/store-core');
  assert.deepEqual(CONDITIONS, {'0':'fair','1':'good','2':'excellent'});
  assert.throws(() => validate({sku:'6565873',zipCode:'96801',condition:'3'}), /Condition/);
});
