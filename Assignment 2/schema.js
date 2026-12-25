/**
 * QuickRate AI — Structured JSON schema, strict response validator, and prompt builders.
 */

import { POPULAR_CODES } from './rates.js';

export const VALID_INTENTS = ['convert', 'split', 'sum', 'compare', 'unsupported'];

/**
 * Standard JSON Schema describing every structured model response.
 */
export const RESPONSE_JSON_SCHEMA = {
  type: 'object',
  required: ['intent', 'target_currency', 'items', 'total_in_target', 'summary', 'assumptions'],
  properties: {
    intent: {
      type: 'string',
      enum: VALID_INTENTS
    },
    target_currency: {
      type: ['string', 'null'],
      pattern: '^[A-Z]{3}$'
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: ['label', 'original_amount', 'original_currency', 'converted_amount', 'rate_used'],
        properties: {
          label: { type: 'string', minLength: 1 },
          original_amount: { type: 'number', minimum: 0 },
          original_currency: { type: 'string', pattern: '^[A-Z]{3}$' },
          converted_amount: { type: 'number', minimum: 0 },
          rate_used: { type: 'number', exclusiveMinimum: 0 }
        }
      }
    },
    total_in_target: {
      type: ['number', 'null'],
      minimum: 0
    },
    summary: {
      type: 'string',
      minLength: 1
    },
    assumptions: {
      type: 'array',
      items: { type: 'string' }
    }
  }
};

/**
 * Gemini-compatible OpenAPI subset schema for `generationConfig.responseSchema`.
 */
export const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['intent', 'target_currency', 'items', 'total_in_target', 'summary', 'assumptions'],
  properties: {
    intent: {
      type: 'STRING',
      enum: VALID_INTENTS
    },
    target_currency: {
      type: 'STRING',
      nullable: true
    },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['label', 'original_amount', 'original_currency', 'converted_amount', 'rate_used'],
        properties: {
          label: { type: 'STRING' },
          original_amount: { type: 'NUMBER' },
          original_currency: { type: 'STRING' },
          converted_amount: { type: 'NUMBER' },
          rate_used: { type: 'NUMBER' }
        }
      }
    },
    total_in_target: {
      type: 'NUMBER',
      nullable: true
    },
    summary: {
      type: 'STRING'
    },
    assumptions: {
      type: 'ARRAY',
      items: { type: 'STRING' }
    }
  }
};

const ISO_CODE_RE = /^[A-Z]{3}$/;

/**
 * Validates a raw LLM response string against `RESPONSE_JSON_SCHEMA`.
 * Strict by design: rejects markdown fences, trailing prose, wrong types, or missing fields.
 *
 * @param {string} rawText
 * @returns {{ ok: true, data: object } | { ok: false, errors: string[], errorMessage: string }}
 */
export function validateCurrencyResponse(rawText) {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    const msg = 'Response was empty. Return a single JSON object matching the schema.';
    return { ok: false, errors: [msg], errorMessage: msg };
  }

  const trimmed = rawText.trim();
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    const msg = `Invalid JSON syntax (${err.message}). Return raw JSON only with no markdown code fences or extra text.`;
    return { ok: false, errors: [msg], errorMessage: msg };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const msg = 'Top-level value must be a JSON object.';
    return { ok: false, errors: [msg], errorMessage: msg };
  }

  const errors = [];

  if (typeof parsed.intent !== 'string' || !VALID_INTENTS.includes(parsed.intent)) {
    errors.push(`"intent" must be one of: ${VALID_INTENTS.join(', ')}.`);
  }

  const isUnsupported = parsed.intent === 'unsupported';

  if (isUnsupported) {
    if (
      parsed.target_currency !== null &&
      !(typeof parsed.target_currency === 'string' && ISO_CODE_RE.test(parsed.target_currency))
    ) {
      errors.push('"target_currency" must be null or a 3-letter uppercase ISO code when intent is "unsupported".');
    }
  } else if (typeof parsed.target_currency !== 'string' || !ISO_CODE_RE.test(parsed.target_currency)) {
    errors.push('"target_currency" must be a 3-letter uppercase ISO-4217 code (e.g., "USD", "INR", "EUR").');
  }

  if (!Array.isArray(parsed.items)) {
    errors.push('"items" must be an array.');
  } else {
    if (!isUnsupported && parsed.items.length === 0) {
      errors.push('"items" must contain at least one conversion item when intent is not "unsupported".');
    }
    parsed.items.forEach((item, idx) => {
      const prefix = `items[${idx}]`;
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        errors.push(`${prefix} must be an object.`);
        return;
      }
      if (typeof item.label !== 'string' || item.label.trim().length === 0) {
        errors.push(`${prefix}.label must be a non-empty string.`);
      }
      if (typeof item.original_amount !== 'number' || !Number.isFinite(item.original_amount) || item.original_amount < 0) {
        errors.push(`${prefix}.original_amount must be a finite non-negative number.`);
      }
      if (typeof item.original_currency !== 'string' || !ISO_CODE_RE.test(item.original_currency)) {
        errors.push(`${prefix}.original_currency must be a 3-letter uppercase ISO code.`);
      }
      if (
        typeof item.converted_amount !== 'number' ||
        !Number.isFinite(item.converted_amount) ||
        item.converted_amount < 0
      ) {
        errors.push(`${prefix}.converted_amount must be a finite non-negative number.`);
      }
      if (typeof item.rate_used !== 'number' || !Number.isFinite(item.rate_used) || item.rate_used <= 0) {
        errors.push(`${prefix}.rate_used must be a finite positive number.`);
      }
    });
  }

  if (isUnsupported) {
    if (
      parsed.total_in_target !== null &&
      !(typeof parsed.total_in_target === 'number' && Number.isFinite(parsed.total_in_target) && parsed.total_in_target >= 0)
    ) {
      errors.push('"total_in_target" must be null or a non-negative number when intent is "unsupported".');
    }
  } else if (
    typeof parsed.total_in_target !== 'number' ||
    !Number.isFinite(parsed.total_in_target) ||
    parsed.total_in_target < 0
  ) {
    errors.push('"total_in_target" must be a finite non-negative number.');
  }

  if (typeof parsed.summary !== 'string' || parsed.summary.trim().length === 0) {
    errors.push('"summary" must be a non-empty string.');
  } else if (parsed.summary.length > 600) {
    errors.push('"summary" must be 600 characters or fewer.');
  }

  if (!Array.isArray(parsed.assumptions)) {
    errors.push('"assumptions" must be an array of strings.');
  } else {
    parsed.assumptions.forEach((entry, idx) => {
      if (typeof entry !== 'string') {
        errors.push(`assumptions[${idx}] must be a string.`);
      }
    });
  }

  if (errors.length > 0) {
    return {
      ok: false,
      errors,
      errorMessage: `Schema validation failed: ${errors.join(' ')}`
    };
  }

  return {
    ok: true,
    data: {
      intent: parsed.intent,
      target_currency: parsed.target_currency,
      items: parsed.items.map((item) => ({
        label: item.label.trim(),
        original_amount: item.original_amount,
        original_currency: item.original_currency,
        converted_amount: item.converted_amount,
        rate_used: item.rate_used
      })),
      total_in_target: parsed.total_in_target,
      summary: parsed.summary.trim(),
      assumptions: parsed.assumptions.map((a) => a.trim()).filter(Boolean)
    }
  };
}

/**
 * Selects a compact, relevant USD-based rate table to include in the system prompt.
 */
export function selectPromptRates(rates = {}, userPrompt = '', defaultCurrencies = ['USD', 'EUR']) {
  const keys = new Set([...POPULAR_CODES, ...defaultCurrencies]);

  // Include any 3-letter currency codes mentioned in the user prompt if present in `rates`
  const mentioned = String(userPrompt || '').toUpperCase().match(/\b[A-Z]{3}\b/g) || [];
  for (const code of mentioned) {
    if (rates[code] > 0) keys.add(code);
  }

  // Add remaining common currencies up to 45 entries so prompt stays compact and cheap
  for (const code of Object.keys(rates)) {
    if (keys.size >= 45) break;
    if (/^[A-Z]{3}$/.test(code) && rates[code] > 0) {
      keys.add(code);
    }
  }

  const subset = {};
  for (const code of keys) {
    if (Number.isFinite(rates[code]) && rates[code] > 0) {
      subset[code] = rates[code];
    }
  }
  subset.USD = 1;
  return subset;
}

/**
 * Builds the system prompt instructing the model to use QuickRate's live rates
 * and emit strict JSON matching `RESPONSE_JSON_SCHEMA`.
 */
export function buildSystemPrompt({ rates = {}, userPrompt = '', defaultTargetCurrency = 'USD' } = {}) {
  const rateSnapshot = selectPromptRates(rates, userPrompt, ['USD', defaultTargetCurrency]);

  return [
    'You are QuickRate AI, a precise currency conversion and travel-math assistant.',
    'Compute all conversions using ONLY the USD-based exchange rates provided below.',
    'Cross-rate formula: rate(FROM -> TO) = rates[TO] / rates[FROM]; converted = amount * rate.',
    `If the user does not specify a target currency, default to ${defaultTargetCurrency}.`,
    'Recognize common number/currency terms: 1 lakh = 100000, 1 crore = 10000000, 1 grand/k = 1000, bucks = USD, quid = GBP.',
    'For "split" queries (splitting a bill among N people), compute each person\'s share in original_amount/converted_amount and set total_in_target to one person\'s share in target_currency (explain the split in summary).',
    'For "compare" queries, convert each option into target_currency as separate items and set total_in_target to the difference or primary compared value, clearly stated in summary.',
    'For non-currency or impossible requests, set intent to "unsupported", target_currency to null, items to [], total_in_target to null, and explain briefly in summary.',
    'Round converted_amount and total_in_target to 2 decimals (0 decimals for JPY/KRW/VND/IDR). Round rate_used to 6 significant digits.',
    '',
    `USD-based exchange rates (1 USD = value): ${JSON.stringify(rateSnapshot)}`,
    '',
    'CRITICAL OUTPUT RULE: Respond with ONLY a single raw JSON object (no markdown fences, no commentary) matching this exact schema:',
    JSON.stringify({
      intent: 'convert | split | sum | compare | unsupported',
      target_currency: '3-letter uppercase ISO code or null if unsupported',
      items: [
        {
          label: 'short description',
          original_amount: 100,
          original_currency: 'USD',
          converted_amount: 92,
          rate_used: 0.92
        }
      ],
      total_in_target: 92,
      summary: '1-2 concise sentences summarizing the answer',
      assumptions: ['optional short note on tax/split/rate']
    })
  ].join('\n');
}

/**
 * Builds the follow-up user prompt for the single retry after validation fails.
 */
export function buildRetryPrompt(originalPrompt, invalidReply, errorMessage) {
  const snippet = String(invalidReply || '').slice(0, 1200);
  return [
    `Original request: ${originalPrompt}`,
    '',
    'Your previous response failed JSON schema validation:',
    errorMessage,
    '',
    'Previous invalid response:',
    snippet || '(empty response)',
    '',
    'Fix EVERY validation error above and return ONLY a single valid raw JSON object matching the required schema (no markdown fences, no prose).'
  ].join('\n');
}
