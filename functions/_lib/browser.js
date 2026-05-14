// Thin wrapper around @cloudflare/puppeteer that adds basic anti-detection
// hooks matching the original Playwright scripts.
import puppeteer from '@cloudflare/puppeteer';

export async function launchBrowser(env) {
  if (!env.BROWSER) {
    throw new Error('BROWSER binding missing. Add `[[browser]] binding = "BROWSER"` to wrangler.toml.');
  }
  return puppeteer.launch(env.BROWSER);
}

export async function newPreparedPage(browser, { userAgent } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  if (userAgent) await page.setUserAgent(userAgent);
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  return page;
}

export const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
