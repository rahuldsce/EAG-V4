import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildSchemaRetryMessage,
  validateFinalAgentResponse
} from '../schema.js';

const VALID_SAMPLE = {
  product_name: 'Apple iPhone 15 (128GB, Black)',
  country: 'IN',
  currency: 'INR',
  best_store: 'Flipkart',
  best_price: 65400,
  savings_amount: 4500,
  savings_percent: 6.4,
  recommendation: 'Buy on Flipkart at ₹65,400 to save ₹4,500 (6.4%) vs Amazon.in.',
  caveats: ['Tata CLiQ price verified via Google Search fallback.']
};

test('validateFinalAgentResponse accepts strictly valid final JSON', () => {
  const res = validateFinalAgentResponse(JSON.stringify(VALID_SAMPLE));
  assert.equal(res.valid, true);
  assert.equal(res.data.best_store, 'Flipkart');
  assert.equal(res.data.savings_amount, 4500);
});

test('validateFinalAgentResponse rejects markdown fences and extra prose', () => {
  const fenced = '```json\n' + JSON.stringify(VALID_SAMPLE) + '\n```';
  const res = validateFinalAgentResponse(fenced);
  assert.equal(res.valid, false);
  assert.match(res.error, /raw JSON object/i);
});

test('validateFinalAgentResponse rejects mismatched country & currency', () => {
  const bad = { ...VALID_SAMPLE, country: 'US', currency: 'INR' };
  const res = validateFinalAgentResponse(JSON.stringify(bad));
  assert.equal(res.valid, false);
  assert.match(res.error, /does not match country/i);
});

test('validateFinalAgentResponse rejects missing keys and unexpected extra keys', () => {
  const missing = { ...VALID_SAMPLE };
  delete missing.recommendation;
  assert.equal(validateFinalAgentResponse(JSON.stringify(missing)).valid, false);

  const extra = { ...VALID_SAMPLE, extra_field: 123 };
  const extraRes = validateFinalAgentResponse(JSON.stringify(extra));
  assert.equal(extraRes.valid, false);
  assert.match(extraRes.error, /Unexpected property/);
});

test('buildSchemaRetryMessage includes exact validation error and forbids more tool calls', () => {
  const msg = buildSchemaRetryMessage('Missing required property "caveats"');
  assert.match(msg, /Missing required property "caveats"/);
  assert.match(msg, /Do NOT call any more tools/i);
});
