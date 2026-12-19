const fs = require('node:fs');
const path = require('node:path');
const { HTML } = require('../server');
// Build only the frontend; do not copy env files or local caches into assets.
if (process.env.BESTBUY_API_KEY && HTML.includes(process.env.BESTBUY_API_KEY)) {
  throw new Error('Refusing to include the API key in frontend assets');
}
const dir = path.join(__dirname, '../worker/public');
fs.mkdirSync(dir, { recursive: true });
const cloudHTML = HTML.replace(/const SOURCES = \{[\s\S]*?\n    \};/, "const SOURCES = { bestbuy: { name: 'Best Buy', color: 'blue' } };")
  .replace(' · <a href="/?scope=all" class="underline">All retailers</a>', '');
fs.writeFileSync(path.join(dir, 'index.html'), cloudHTML);
console.log('Built worker/public/index.html');
