import test from 'node:test';
import assert from 'node:assert/strict';

import {
  detectStoreFromUrl,
  getDefaultSelectedStoreIds,
  getStoresForCountry
} from '../stores.js';
import {
  computeComparisonSummary,
  formatPrice,
  formatPriceDelta,
  parsePrice
} from '../priceUtils.js';

test('detectStoreFromUrl identifies India and US stores accurately', () => {
  const inAmazon = detectStoreFromUrl('https://www.amazon.in/Apple-iPhone-15-128-GB/dp/B0CHX1W1XY');
  assert.equal(inAmazon.country, 'IN');
  assert.equal(inAmazon.store.id, 'amazon_in');
  assert.equal(inAmazon.isProductPage, true);

  const usAmazon = detectStoreFromUrl('https://www.amazon.com/dp/B0CHX1W1XY');
  assert.equal(usAmazon.country, 'US');
  assert.equal(usAmazon.store.id, 'amazon_us');
  assert.equal(usAmazon.isProductPage, true);

  const flipkart = detectStoreFromUrl('https://www.flipkart.com/apple-iphone-15/p/itm6ac6485515ae4');
  assert.equal(flipkart.country, 'IN');
  assert.equal(flipkart.store.id, 'flipkart');
  assert.equal(flipkart.isProductPage, true);

  const walmart = detectStoreFromUrl('https://www.walmart.com/ip/Apple-AirPods-Pro/123456');
  assert.equal(walmart.country, 'US');
  assert.equal(walmart.store.id, 'walmart');
  assert.equal(walmart.isProductPage, true);

  const nonStore = detectStoreFromUrl('https://example.com/news');
  assert.equal(nonStore.store, null);
  assert.equal(nonStore.country, null);
});

test('supports exactly 2 countries (IN and US) with 5 stores each', () => {
  assert.equal(getStoresForCountry('IN').length, 5);
  assert.equal(getStoresForCountry('US').length, 5);
  assert.ok(getDefaultSelectedStoreIds('IN').includes('flipkart'));
  assert.ok(getDefaultSelectedStoreIds('IN').includes('tatacliq'));
  assert.ok(getDefaultSelectedStoreIds('US').includes('walmart'));
});

test('parsePrice handles Indian lakhs, US decimals, and rejects invalid strings', () => {
  assert.equal(parsePrice('₹69,900'), 69900);
  assert.equal(parsePrice('Rs. 1,29,990.50'), 129990.5);
  assert.equal(parsePrice('$1,199.99'), 1199.99);
  assert.equal(parsePrice('Free'), null);
  assert.equal(parsePrice(0), null);
});

test('formatPriceDelta and computeComparisonSummary rank exact deals above variant mismatches', () => {
  const cheaper = formatPriceDelta(65400, 69900, 'IN');
  assert.equal(cheaper.direction, 'cheaper');
  assert.equal(cheaper.diff, -4500);
  assert.match(cheaper.label, /Save/);
  assert.ok(formatPrice(65400, 'IN').includes('65,400'));

  const summary = computeComparisonSummary(
    {
      storeId: 'amazon_in',
      storeName: 'Amazon.in',
      storeColor: '#FF9900',
      title: 'Apple iPhone 15 128GB',
      price: 69900
    },
    [
      {
        storeId: 'flipkart',
        storeName: 'Flipkart',
        matchType: 'exact_match',
        status: 'found',
        price: 65400
      },
      {
        storeId: 'tatacliq',
        storeName: 'Tata CLiQ',
        matchType: 'variant_mismatch',
        status: 'found',
        price: 61000
      }
    ]
  );

  // Best deal must be Flipkart (exact_match), NOT Tata CLiQ (variant_mismatch)
  assert.equal(summary.bestDeal.storeId, 'flipkart');
  assert.equal(summary.savings.amount, 4500);
  assert.equal(summary.savings.isCurrentCheapest, false);
  assert.equal(summary.ranked[0].storeId, 'flipkart');
  assert.equal(summary.ranked[1].storeId, 'amazon_in');
  assert.equal(summary.ranked[2].storeId, 'tatacliq');
});
