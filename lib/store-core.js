const CONDITIONS = { '0': 'fair', '1': 'good', '2': 'excellent' };
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function validate({ sku, zipCode, condition = '0' }) {
  if (!/^\d{6,10}$/.test(String(sku))) throw new Error('SKU must contain 6–10 digits');
  if (!/^\d{5}$/.test(String(zipCode))) throw new Error('ZIP must contain 5 digits');
  if (!Object.hasOwn(CONDITIONS, condition)) throw new Error('Condition must be 0=fair, 1=good, or 2=excellent');
}
function headers(sku) {
  return { 'User-Agent': UA, Accept: 'application/json', 'Accept-Language': 'en-US,en;q=0.9',
    'Content-Type': 'application/json', Origin: 'https://www.bestbuy.com',
    Referer: `https://www.bestbuy.com/site/${sku}.p?skuId=${sku}`,
    'sec-ch-ua': '"Chromium";v="143", "Google Chrome";v="143", "Not_A Brand";v="99"',
    'sec-ch-ua-mobile': '?0', 'sec-ch-ua-platform': '"macOS"' };
}
async function retry(fn, { retries = 2, log = () => {}, delay = sleep } = {}) {
  for (let attempt = 0; ; attempt++) {
    try { return await fn(); } catch (error) {
      if (attempt >= retries || error.permanent) throw error;
      const ms = 1000 * 2 ** attempt;
      log(`Attempt ${attempt + 1} failed: ${error.message}; retrying in ${ms}ms`);
      await delay(ms, error);
    }
  }
}
module.exports = { CONDITIONS, UA, sleep, validate, headers, retry };
