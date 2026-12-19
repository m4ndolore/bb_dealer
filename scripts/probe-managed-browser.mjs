#!/usr/bin/env node
import dotenv from 'dotenv';
import { probeBrowserless } from '../worker/src/browserless-probe.js';
dotenv.config({ path: 'worker/.dev.vars', quiet: true });
const [sku = '6565873', zipCode = '96801', condition = '2'] = process.argv.slice(2);
try {
  const result = await probeBrowserless({ sku, zipCode, condition }, process.env.BROWSERLESS_TOKEN);
  console.log(JSON.stringify({ sku, zipCode, condition, buttonState: result.buttonState,
    stores: result.stores.map(({ id, name, quantity }) => ({ id, name, quantity })) }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
