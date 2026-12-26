/**
 * PriceScout Agent — Final Response JSON Schema Contract & Validator.
 *
 * Ensures the agent's final answer ALWAYS follows a consistent, machine-readable
 * contract (and triggers a clean 1-turn self-correction retry if the model drifts).
 */

export const VALID_COUNTRIES = ['IN', 'US'];
export const VALID_CURRENCIES = ['INR', 'USD'];

export const FINAL_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'product_name',
    'country',
    'currency',
    'best_store',
    'best_price',
    'savings_amount',
    'savings_percent',
    'recommendation',
    'caveats'
  ],
  properties: {
    product_name: { type: 'string', minLength: 2 },
    country: { type: 'string', enum: VALID_COUNTRIES },
    currency: { type: 'string', enum: VALID_CURRENCIES },
    best_store: { type: 'string' },
    best_price: { type: ['number', 'null'], minimum: 0 },
    savings_amount: { type: 'number', minimum: 0 },
    savings_percent: { type: 'number', minimum: 0, maximum: 100 },
    recommendation: { type: 'string', minLength: 5 },
    caveats: {
      type: 'array',
      items: { type: 'string' }
    }
  }
};

/**
 * Schema prompt instructions injected into the agent's system prompt so the final turn
 * (after all tool calls finish) returns strictly valid JSON matching `FINAL_RESPONSE_SCHEMA`.
 */
export function buildFinalSchemaInstructions() {
  return [
    'FINAL RESPONSE CONTRACT (STRICT JSON):',
    'When you have finished calling tools and are ready to give your final answer, respond ONLY with a single raw JSON object (no markdown fences, no extra prose) matching this exact schema:',
    '{',
    '  "product_name": "Clean normalized product title",',
    '  "country": "IN" | "US",',
    '  "currency": "INR" | "USD",',
    '  "best_store": "Name of lowest-priced exact-match store (or empty string if none found)",',
    '  "best_price": 65400 or null,',
    '  "savings_amount": 4500 (0 if current store is cheapest or baseline unknown),',
    '  "savings_percent": 6.4 (0 if none),',
    '  "recommendation": "Concise 1-2 sentence buying recommendation citing exact store and price.",',
    '  "caveats": ["Optional notes like Web Fallback source, blocked stores, or variant differences"]',
    '}'
  ].join('\n');
}

/**
 * Strictly parses and validates a raw final LLM response against `FINAL_RESPONSE_SCHEMA`.
 * Returns `{ valid: true, data }` or `{ valid: false, error }`.
 */
export function validateFinalAgentResponse(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { valid: false, error: 'Final response was empty; expected a JSON object.' };
  }

  const trimmed = rawText.trim();
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    // Allow fenced JSON only if explicitly extracted? Keep strict like Assignment 2:
    // reject markdown fences or prose so the contract stays clean and testable!
    return {
      valid: false,
      error:
        'Final response must be a raw JSON object with no markdown code fences or surrounding prose.'
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, error: 'Final response must be a JSON object.' };
  }

  const allowedKeys = new Set(FINAL_RESPONSE_SCHEMA.required);
  for (const key of Object.keys(parsed)) {
    if (!allowedKeys.has(key)) {
      return { valid: false, error: `Unexpected property "${key}" in final JSON response.` };
    }
  }

  for (const key of FINAL_RESPONSE_SCHEMA.required) {
    if (!(key in parsed)) {
      return { valid: false, error: `Missing required property "${key}" in final JSON response.` };
    }
  }

  if (typeof parsed.product_name !== 'string' || parsed.product_name.trim().length < 2) {
    return { valid: false, error: '"product_name" must be a non-empty string (at least 2 chars).' };
  }

  if (!VALID_COUNTRIES.includes(parsed.country)) {
    return { valid: false, error: `"country" must be one of ${VALID_COUNTRIES.join(', ')}.` };
  }

  if (!VALID_CURRENCIES.includes(parsed.currency)) {
    return { valid: false, error: `"currency" must be one of ${VALID_CURRENCIES.join(', ')}.` };
  }

  if (
    (parsed.country === 'IN' && parsed.currency !== 'INR') ||
    (parsed.country === 'US' && parsed.currency !== 'USD')
  ) {
    return {
      valid: false,
      error: `Currency "${parsed.currency}" does not match country "${parsed.country}" (expected ${
        parsed.country === 'IN' ? 'INR' : 'USD'
      }).`
    };
  }

  if (typeof parsed.best_store !== 'string') {
    return { valid: false, error: '"best_store" must be a string (empty string if none found).' };
  }

  if (
    parsed.best_price !== null &&
    (typeof parsed.best_price !== 'number' || !Number.isFinite(parsed.best_price) || parsed.best_price < 0)
  ) {
    return { valid: false, error: '"best_price" must be a non-negative number or null.' };
  }

  if (
    typeof parsed.savings_amount !== 'number' ||
    !Number.isFinite(parsed.savings_amount) ||
    parsed.savings_amount < 0
  ) {
    return { valid: false, error: '"savings_amount" must be a non-negative number.' };
  }

  if (
    typeof parsed.savings_percent !== 'number' ||
    !Number.isFinite(parsed.savings_percent) ||
    parsed.savings_percent < 0 ||
    parsed.savings_percent > 100
  ) {
    return { valid: false, error: '"savings_percent" must be a number between 0 and 100.' };
  }

  if (typeof parsed.recommendation !== 'string' || parsed.recommendation.trim().length < 5) {
    return { valid: false, error: '"recommendation" must be a non-empty string (at least 5 chars).' };
  }

  if (
    !Array.isArray(parsed.caveats) ||
    parsed.caveats.some((item) => typeof item !== 'string')
  ) {
    return { valid: false, error: '"caveats" must be an array of strings.' };
  }

  return {
    valid: true,
    data: {
      product_name: parsed.product_name.trim(),
      country: parsed.country,
      currency: parsed.currency,
      best_store: parsed.best_store.trim(),
      best_price: parsed.best_price,
      savings_amount: Math.round(parsed.savings_amount * 100) / 100,
      savings_percent: Math.round(parsed.savings_percent * 10) / 10,
      recommendation: parsed.recommendation.trim(),
      caveats: parsed.caveats.map((c) => c.trim()).filter(Boolean)
    }
  };
}

/**
 * Builds the exact self-correction prompt appended to `contents` when the final
 * response fails `validateFinalAgentResponse` on its first attempt.
 */
export function buildSchemaRetryMessage(validationError) {
  return [
    `Your final response failed JSON schema validation: ${validationError}`,
    'Do NOT call any more tools. Reply ONLY with a single raw JSON object (no markdown fences or extra text) matching FINAL_RESPONSE_SCHEMA.'
  ].join('\n');
}
