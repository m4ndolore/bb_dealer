require('dotenv').config({ path: ['.env.local', '.env'], quiet: true });
const { fetchFulfillment } = require('../lib/fulfillment-availability');
const [sku='6397846', zipCode='96801', condition='0'] = process.argv.slice(2);
fetchFulfillment({sku,zipCode,condition}, process.env.BESTBUY_API_KEY)
  .then(result => console.log(JSON.stringify({sku,zipCode,condition,...result},null,2)))
  .catch(error => { console.error(error.message.replace(/apiKey=[^&\s]+/gi,'apiKey=[REDACTED]'));process.exitCode=1; });
