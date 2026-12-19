const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const cdp = await browser.newBrowserCDPSession();
  const targets = await cdp.send('Target.getTargets');
  console.log(JSON.stringify({ targets: targets.targetInfos.map(t => ({ type: t.type, title: t.type === 'page' ? t.title : undefined,
    host: (() => { try { return new URL(t.url).hostname; } catch { return ''; } })() })) }));
  for (const page of browser.contexts().flatMap(c => c.pages())) {
    const url = new URL(page.url());
    console.log(JSON.stringify({ host: url.hostname, path: url.pathname }));
    if (url.hostname !== 'www.bestbuy.com') continue;
    await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 2000));
    const inspect = () => ({
      title: document.title, readyState: document.readyState,
      documentHost: location.hostname, documentPath: location.pathname,
      textLength: document.body?.innerText.length,
      errorText: document.body?.innerText.split('\n').filter(s => /access denied|can't be reached|ERR_|forbidden|blocked|unusual traffic|verify you are human|temporarily unavailable/i.test(s)).slice(0, 6),
      productLinks: [...document.querySelectorAll('a[href]')].map(a => ({ text: a.innerText?.trim(), path: new URL(a.href, location.href).pathname }))
        .filter(a => /\/sku\/|\.p$/.test(a.path)).slice(-25),
      dialogs: [...document.querySelectorAll('[role="dialog"]')].map(d => ({ text: d.innerText?.slice(0, 10000),
        buttons: [...d.querySelectorAll('button')].map(b => ({ text: b.innerText, label: b.getAttribute('aria-label') })) })),
      buttons: [...document.querySelectorAll('button,a')].map(e => ({ text: e.innerText?.trim(), href: e.getAttribute('href') }))
        .filter(e => /more options from/i.test(e.text || '')).slice(0, 10),
      inventoryText: document.body.innerText.split('\n').map(s => s.trim())
        .filter(s => /open.box|pickup|shipping|sold out|excellent|satisfactory|fair|good|\$[\d,]+/.test(s.toLowerCase())).slice(-100),
      endpoints: [...new Set(performance.getEntriesByType('resource').map(r => {
        try { const u = new URL(r.name); return /bestbuy.com$/.test(u.hostname) && /availability|fulfillment|graphql|buying|offer/i.test(u.pathname) ? u.pathname : null; }
        catch { return null; }
      }).filter(Boolean))]
    });
    const session = await page.context().newCDPSession(page);
    const { frameTree } = await session.send('Page.getFrameTree');
    const { executionContextId } = await session.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'inventory-inspection' });
    const result = await session.send('Runtime.evaluate', { expression: `(${inspect.toString()})()`, contextId: executionContextId, returnByValue: true });
    console.log(JSON.stringify(result.result.value || { error: result.exceptionDetails?.text }, null, 2));
  }
})().then(()=>process.exit(0)).catch(e=>{console.error(e.message.split('\n')[0]);process.exit(1)});
