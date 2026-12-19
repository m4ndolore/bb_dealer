// Read-only drawer interaction. Captures remain private inside the container.
const { chromium } = require('playwright');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const page = browser.contexts().flatMap(c => c.pages()).find(p => new URL(p.url()).hostname === 'www.bestbuy.com');
  if (!page) throw new Error('Best Buy page is not open');
  const session = await page.context().newCDPSession(page);
  const { frameTree } = await session.send('Page.getFrameTree');
  const { executionContextId } = await session.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'drawer-capture' });
  const requests = new Map(), responses = new Map(), jobs = [];
  fs.mkdirSync('/tmp/bestbuy-drawer-capture', { recursive: true, mode: 0o700 });
  await session.send('Network.enable');
  session.on('Network.requestWillBeSent', event => {
    const u = new URL(event.request.url);
    if (u.hostname === 'www.bestbuy.com' && /graphql|storeAvailability/.test(u.pathname)) requests.set(event.requestId, {
      path: u.pathname, url: event.request.url, body: event.request.postData,
      headers: Object.fromEntries(Object.entries(event.request.headers).filter(([key]) => key.toLowerCase() === 'x-client-id'))
    });
  });
  session.on('Network.responseReceived', event => {
    if (requests.has(event.requestId)) responses.set(event.requestId, event.response.status);
  });
  session.on('Network.loadingFinished', event => {
    if (!responses.has(event.requestId)) return;
    jobs.push((async () => {
      const request = requests.get(event.requestId);
      const raw = await session.send('Network.getResponseBody', { requestId: event.requestId });
      const response = JSON.parse(raw.base64Encoded ? Buffer.from(raw.body, 'base64').toString() : raw.body);
      const file = `/tmp/bestbuy-drawer-capture/${event.requestId.replace(/[^\w.-]/g, '_')}.json`;
      fs.writeFileSync(file, JSON.stringify({ request, response }), { mode: 0o600 });
      console.log(JSON.stringify({ file, path: request.path, status: responses.get(event.requestId), responseKeys: Object.keys(response) }));
    })().catch(() => console.log('A drawer response could not be captured')));
  });
  const evaluate = expression => session.send('Runtime.evaluate', { expression, contextId: executionContextId, returnByValue: true });
  await evaluate(`document.querySelector('[role="dialog"] button[aria-label="Close"]')?.click()`);
  await new Promise(r => setTimeout(r, 500));
  const label = `More options from $${process.argv[2] || '1,134.99'}`;
  const clicked = await evaluate(`(() => { const b = [...document.querySelectorAll('button,a')].find(b => b.innerText.includes(${JSON.stringify(label)})); if (!b) return false; b.click(); return true; })()`);
  if (!clicked.result.value) throw new Error('Previously observed buying-options button not found');
  await new Promise(r => setTimeout(r, 10000));
  await Promise.all(jobs);
})().then(()=>process.exit(0)).catch(e=>{console.error(e.message.split('\n')[0]);process.exit(1)});
