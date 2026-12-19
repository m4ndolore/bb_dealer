const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { validate } = require('./store-core');
const execute = promisify(execFile);

async function homelabLookup(options, run = execute) {
  validate(options);
  const storeId = options.storeId || await require('./fulfillment-availability').nearestStore(options.zipCode, options.apiKey || process.env.BESTBUY_API_KEY);
  if (!/^\d+$/.test(String(storeId))) throw new Error('No nearby pickup store found for homelab lookup');
  // All interpolated arguments have strict numeric validation above. No shell
  // locally; the fixed remote command only performs a read-only stock request.
  const command = 'env -u NODE_OPTIONS node bestbuy-manual-browser/lookup.cjs ' +
    `${options.sku} ${options.zipCode} ${options.condition} ${storeId}`;
  let stdout;
  try {
    ({ stdout } = await run('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', 'gauntlet', command],
      { timeout: 35000, maxBuffer: 1024 * 1024, env: { ...process.env, NODE_OPTIONS: '' } }));
  } catch {
    throw new Error('Gauntlet fulfillment request failed; check SSH and the upstream API');
  }
  let result;
  try { result = JSON.parse(stdout); } catch { throw new Error('Gauntlet returned invalid availability data'); }
  if (String(result.sku) !== String(options.sku) || result.zipCode !== options.zipCode ||
      String(result.condition) !== String(options.condition) || !Array.isArray(result.stores)) {
    throw new Error('Gauntlet returned mismatched availability data');
  }
  return result;
}
module.exports = { homelabLookup };
