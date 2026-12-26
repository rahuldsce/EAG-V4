import test from 'node:test';
import assert from 'node:assert/strict';

import { TOOL_DECLARATIONS, executeTool } from '../tools.js';

test('defines at least 3 custom tools with names, descriptions, and schemas', () => {
  assert.ok(TOOL_DECLARATIONS.length >= 4);
  for (const decl of TOOL_DECLARATIONS) {
    assert.ok(decl.name && typeof decl.name === 'string');
    assert.ok(decl.description && decl.description.length > 20);
    assert.equal(decl.parameters.type, 'OBJECT');
  }
});

test('search_ecommerce_store returns helpful error on wrong country store_id', async () => {
  const res = await executeTool(
    'search_ecommerce_store',
    { store_id: 'walmart', country: 'IN', query: 'Apple iPhone 15 128GB' },
    { countryCode: 'IN', allowedStoreIds: ['flipkart', 'tatacliq'] }
  );
  assert.equal(res.ok, false);
  assert.match(res.error, /belongs to US, not IN/i);
  assert.match(res.error, /flipkart/);
});

test('search_ecommerce_store guides LLM to fallback_web_search when blocked by bot check', async () => {
  const res = await executeTool(
    'search_ecommerce_store',
    { store_id: 'flipkart', country: 'IN', query: 'Apple iPhone 15 128GB' },
    {
      countryCode: 'IN',
      allowedStoreIds: ['flipkart', 'tatacliq'],
      enableSearchFallback: true,
      searchStoreTab: async () => ({ status: 'blocked', reason: 'CAPTCHA check', candidates: [] })
    }
  );
  assert.equal(res.ok, false);
  assert.equal(res.blocked, true);
  assert.match(res.error, /fallback_web_search/);
});

test('compare_and_rank_prices flags suspicious accessory prices (<30% of baseline)', async () => {
  let captured = null;
  const res = await executeTool(
    'compare_and_rank_prices',
    {
      country: 'IN',
      baseline_store_id: 'amazon_in',
      baseline_title: 'Apple iPhone 15 128GB',
      baseline_price: 69900,
      offers: [
        {
          store_id: 'flipkart',
          status: 'found',
          match_type: 'exact_match',
          source: 'live_tab',
          title: 'Silicone Case for iPhone 15',
          price: 499
        }
      ]
    },
    {
      countryCode: 'IN',
      onComparisonComputed: (summary) => {
        captured = summary;
      }
    }
  );
  assert.equal(res.ok, true);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /below 30% of baseline/i);
  assert.ok(captured);
});

test('executeTool returns helpful error for unknown tool name without throwing', async () => {
  const res = await executeTool('non_existent_tool', {}, {});
  assert.equal(res.ok, false);
  assert.match(res.error, /Unknown tool "non_existent_tool"/);
  assert.match(res.error, /get_active_product/);
});
