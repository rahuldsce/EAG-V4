import test from 'node:test';
import assert from 'node:assert/strict';

import { runPriceScoutAgent } from '../agent.js';

function makeGeminiResponse(parts, promptTokens = 100, outputTokens = 40) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ content: { role: 'model', parts } }],
      usageMetadata: {
        promptTokenCount: promptTokens,
        candidatesTokenCount: outputTokens
      }
    })
  };
}

test('runPriceScoutAgent carries full growing history across multiple turns and self-corrects schema once', async () => {
  const seenHistoryLengths = [];
  let callIndex = 0;

  const mockFetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    seenHistoryLengths.push(body.contents.length);
    callIndex += 1;

    // Turn 1: Inspect active tab
    if (callIndex === 1) {
      return makeGeminiResponse([
        { text: 'First, I will read the product on your open Amazon.in tab.' },
        { functionCall: { name: 'get_active_product', args: { reason: 'Read active tab' } } }
      ]);
    }

    // Turn 2: Search Flipkart
    if (callIndex === 2) {
      return makeGeminiResponse([
        { text: 'I found Apple iPhone 15 128GB at ₹69,900 on Amazon.in. Searching Flipkart next.' },
        {
          functionCall: {
            name: 'search_ecommerce_store',
            args: { store_id: 'flipkart', country: 'IN', query: 'Apple iPhone 15 128GB Black' }
          }
        }
      ]);
    }

    // Turn 3: Rank prices deterministically
    if (callIndex === 3) {
      return makeGeminiResponse([
        { text: 'Flipkart has an exact match at ₹65,400. Computing exact savings now.' },
        {
          functionCall: {
            name: 'compare_and_rank_prices',
            args: {
              country: 'IN',
              baseline_store_id: 'amazon_in',
              baseline_title: 'Apple iPhone 15 (128GB, Black)',
              baseline_price: 69900,
              offers: [
                {
                  store_id: 'flipkart',
                  status: 'found',
                  match_type: 'exact_match',
                  source: 'live_tab',
                  title: 'APPLE iPhone 15 (Black, 128 GB)',
                  price: 65400,
                  url: 'https://www.flipkart.com/apple-iphone-15/p/itm123',
                  note: 'Exact match'
                }
              ]
            }
          }
        }
      ]);
    }

    // Turn 4: Intentionally return prose (invalid schema!) to test 1-retry self-correction
    if (callIndex === 4) {
      return makeGeminiResponse([
        { text: 'Flipkart is cheaper by ₹4,500!' }
      ]);
    }

    // Turn 5: Self-corrected valid JSON matching schema.js!
    return makeGeminiResponse([
      {
        text: JSON.stringify({
          product_name: 'Apple iPhone 15 (128GB, Black)',
          country: 'IN',
          currency: 'INR',
          best_store: 'Flipkart',
          best_price: 65400,
          savings_amount: 4500,
          savings_percent: 6.4,
          recommendation: 'Buy on Flipkart at ₹65,400 to save ₹4,500 (6.4%) compared to Amazon.in.',
          caveats: []
        })
      }
    ]);
  };

  const result = await runPriceScoutAgent({
    modelId: 'gemini-3.8-flash',
    apiKey: 'test-key',
    countryCode: 'IN',
    selectedStoreIds: ['flipkart'],
    currentStoreId: 'amazon_in',
    fetchImpl: mockFetch,
    adapters: {
      getActiveProduct: async () => ({
        detected: true,
        storeId: 'amazon_in',
        country: 'IN',
        title: 'Apple iPhone 15 (128 GB) - Black',
        price: 69900,
        url: 'https://www.amazon.in/dp/B0CHX1W1XY'
      }),
      searchStoreTab: async () => ({
        status: 'ok',
        candidates: [
          {
            title: 'APPLE iPhone 15 (Black, 128 GB)',
            price: 65400,
            url: 'https://www.flipkart.com/apple-iphone-15/p/itm123',
            inStock: true
          }
        ]
      })
    }
  });

  // Verify `contents` grew monotonically on EVERY turn: 1 -> 3 -> 5 -> 7 -> 9
  assert.deepEqual(seenHistoryLengths, [1, 3, 5, 7, 9]);
  assert.equal(result.status, 'completed');
  assert.equal(result.trace.length, 5);
  assert.equal(result.schemaStatus.valid, true);
  assert.equal(result.schemaStatus.retried, true);
  assert.equal(result.finalStructured.best_store, 'Flipkart');
  assert.equal(result.finalStructured.savings_amount, 4500);
  assert.equal(result.comparison.best_deal.store_id, 'flipkart');
});
