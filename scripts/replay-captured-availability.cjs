// Read-only fulfillment replay. --session sends captured cookies only to the
// exact Best Buy endpoint, with redirects disabled. Never prints cookie values.
const fs = require('node:fs');
(async () => {
  const har=JSON.parse(fs.readFileSync('cache/bestbuy-safari.har','utf8'));
  const entry=har.log.entries.find(e=>e.request.url==='https://www.bestbuy.com/productfulfillment/c/api/2.0/storeAvailability');
  if(!entry)throw new Error('No captured storeAvailability request');
  const body=JSON.parse(entry.request.postData.text);
  for(const item of body.items){if(item.reservationToken)throw new Error('Refusing to send a reservation token');}
  const allowed=new Set(['content-type','accept','accept-language','user-agent','origin','referer']);
  const group = process.argv.find(a=>a.startsWith('--cookie-group='))?.split('=')[1];
  const groups = { abck:['_abck'], bm:['bm_s','bm_so','bm_sz','bm_lso','bm_mi'], ak:['ak_bmsc'], routing:['bby_rdp','CTT','SID','akacd_PR_www_bestbuy_com','bby_loc_lb','bby_cbc_lb','bby_suggest_lb','AWSELB','AWSELBCORS'], location:['locStoreId','locDestZip','customerZipCode','physical_dma','sc-location-v2'], bot:['_abck','ak_bmsc','bm_s','bm_so','bm_sz','bm_lso','bm_mi'] };
  if(group && !groups[group])throw new Error('Unknown cookie group');
  if(process.argv.includes('--session') || group) allowed.add('cookie');
  const headers=Object.fromEntries(entry.request.headers.filter(h=>allowed.has(h.name.toLowerCase())).map(h=>[h.name,h.value]));
  if(group){const key=Object.keys(headers).find(k=>k.toLowerCase()==='cookie');headers[key]=headers[key].split(';').filter(c=>groups[group].includes(c.trim().split('=')[0])).join(';');}
  if(process.argv.includes('--fresh-session')) {
    const warm=await fetch(entry.request.url,{method:'POST',redirect:'error',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
    const cookies=warm.headers.getSetCookie().map(c=>c.split(';')[0]).filter(c=>['_abck','ak_bmsc','bm_s','bm_so','bm_sz','bm_lso','bm_mi'].includes(c.split('=')[0]));
    await warm.arrayBuffer();
    headers.Cookie=cookies.join('; ');
    console.log('Fresh session cookie names:',cookies.map(c=>c.split('=')[0]));
  }
  const r=await fetch(entry.request.url,{method:'POST',redirect:'error',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
  console.log('Captured request replay',group || (process.argv.includes('--session')?'with session':'without session'),'HTTP',r.status);
  const text=await r.text();fs.writeFileSync('cache/captured-replay-response.json',text);
  let data;try{data=JSON.parse(text)}catch{console.log('Non-JSON response');return}
  console.log(JSON.stringify({buttons:data.buttonState?.map(b=>({sku:b.skuId,condition:b.condition,state:b.buttonState})),nearbyStores:data.ispu?.locations?.length,items:data.ispu?.items?.map(i=>({sku:i.sku,stock:i.locations?.filter(l=>Number(l.availability?.availablePickupQuantity)>0).map(l=>({id:l.locationId,quantity:l.availability.availablePickupQuantity}))}))},null,2));
})().catch(e=>{console.error(e.name,e.message,e.cause?.code || '');process.exitCode=1});
