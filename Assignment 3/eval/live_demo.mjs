/**
 * PriceScout Agent — Live Multi-Turn Gemini Verification Script.
 *
 * Runs the REAL `runPriceScoutAgent` loop against Google Gemini (`$GEMINI_API_KEY`)
 * using realistic simulated Chrome tab adapters (including a bot-check on Tata CLiQ
 * that exercises our real `fallback_web_search` Google Search Grounding tool!).
 *
 * Run:
 *   GEMINI_API_KEY="..." node eval/live_demo.mjs
 */

import { runPriceScoutAgent } from '../agent.js';

const apiKey = process.env.GEMINI_API_KEY || '';
const modelId = process.env.GEMINI_MODEL || 'gemini-3.8-flash';

if (!apiKey) {
  console.error('Missing GEMINI_API_KEY environment variable.');
  process.exit(1);
}

console.log(`\n🚀 Running live multi-turn PriceScout Agent with ${modelId}...\n`);

const result = await runPriceScoutAgent({
  modelId,
  apiKey,
  countryCode: 'IN',
  selectedStoreIds: ['flipkart', 'tatacliq'],
  currentStoreId: 'amazon_in',
  enableSearchFallback: true,
  adapters: {
    getActiveProduct: async () => ({
      detected: true,
      storeId: 'amazon_in',
      country: 'IN',
      title: 'Apple iPhone 15 (128 GB) - Black | Super Retina XDR Display',
      price: 69900,
      mrp: 79900,
      brand: 'Apple',
      sku: 'B0CHX1W1XY',
      url: 'https://www.amazon.in/dp/B0CHX1W1XY',
      specs: ['128 GB', 'Black']
    }),
    searchStoreTab: async (store) => {
      if (store.id === 'flipkart') {
        // Include an accessory decoy + wrong 256GB variant + exact 128GB match to verify agent judgment!
        return {
          status: 'ok',
          candidates: [
            {
              title: 'Back Cover Case for Apple iPhone 15 (Transparent)',
              price: 299,
              url: 'https://www.flipkart.com/case-iphone-15/p/itm0001',
              inStock: true
            },
            {
              title: 'Apple iPhone 15 (Black, 128 GB)',
              price: 65499,
              mrp: 79900,
              url: 'https://www.flipkart.com/apple-iphone-15-black-128-gb/p/itm6ac6485515ae4',
              inStock: true
            },
            {
              title: 'Apple iPhone 15 (Black, 256 GB)',
              price: 75499,
              mrp: 89900,
              url: 'https://www.flipkart.com/apple-iphone-15-black-256-gb/p/itm9999',
              inStock: true
            }
          ]
        };
      }
      // Simulate a bot check on Tata CLiQ to exercise real live Gemini Google Search Grounding fallback!
      return {
        status: 'blocked',
        reason: 'Store displayed a human verification / bot check page.',
        candidates: []
      };
    }
  },
  onEvent: (ev) => {
    if (ev.type === 'turn_start') {
      console.log(`── Turn ${ev.turn} (carrying ${ev.historyMessageCount} messages in history) ──`);
    } else if (ev.type === 'tool_start') {
      console.log(`   🔧 Tool Call: ${ev.toolName}(${JSON.stringify(ev.args)})`);
    } else if (ev.type === 'tool_result') {
      const c = ev.callRecord;
      console.log(
        `   📦 Tool Result [${c.ok ? 'OK' : 'ERROR'}] (${c.durationMs}ms):`,
        c.ok ? c.result?.store_name || c.result?.best_deal?.store_name || 'ok' : c.result?.error
      );
    } else if (ev.type === 'turn_complete' && ev.turnRecord.reasoning) {
      console.log(`   💭 Reasoning: ${ev.turnRecord.reasoning.slice(0, 180)}`);
    }
  }
});

console.log('\n══════════════════════════════════════════════');
console.log('Schema valid:', result.schemaStatus);
console.log('Final Structured JSON:', JSON.stringify(result.finalStructured, null, 2));
console.log('Metrics:', result.metrics);
console.log('══════════════════════════════════════════════\n');

if (!result.schemaStatus?.valid) {
  process.exit(1);
}
