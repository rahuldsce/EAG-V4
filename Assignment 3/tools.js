/**
 * PriceScout Agent — Step 2: Custom Tool Definitions & Dispatcher.
 *
 * Every tool has:
 *  1. A clear, descriptive name
 *  2. A Gemini `functionDeclaration` JSON schema (telling the LLM what inputs to pass)
 *  3. Input validation + helpful, actionable error messages so the LLM can self-correct
 *
 * The 4 custom tools for our E-Commerce Price Comparison Agent:
 *  1. `get_active_product`      — Reads the current browser tab to perceive product & price
 *  2. `search_ecommerce_store`  — Searches a target store in a real Chrome background tab
 *  3. `fallback_web_search`     — Hybrid Gemini Google Search fallback if a store fails/blocks
 *  4. `compare_and_rank_prices` — Deterministic price math, accessory guard, and deal ranking
 */

import {
  COUNTRIES,
  getCountryConfig,
  getStoreById,
  getStoresForCountry
} from './stores.js';
import {
  computeComparisonSummary,
  formatPrice,
  formatPriceDelta,
  parsePrice
} from './priceUtils.js';

// ── 1. Tool Schemas (sent to Gemini in `tools: [{ functionDeclarations }]`) ──

export const TOOL_DECLARATIONS = [
  {
    name: 'get_active_product',
    description:
      'Reads the product title, current price, store name, country (IN or US), brand, SKU, and variant specs from the user’s currently open Chrome tab. Always call this first unless the user already supplied a manual product query.',
    parameters: {
      type: 'OBJECT',
      properties: {
        reason: {
          type: 'STRING',
          description: 'Short note explaining why you are inspecting the active tab.'
        }
      }
    }
  },
  {
    name: 'search_ecommerce_store',
    description:
      'Opens a live background Chrome tab on the requested e-commerce store and returns the top rendered product search listings (title, price, URL, inStock). Use a clean 3-8 word search query without marketing fluff. Never call this for the store the user is already viewing.',
    parameters: {
      type: 'OBJECT',
      properties: {
        store_id: {
          type: 'STRING',
          description:
            'Store identifier. For India (IN): amazon_in, flipkart, tatacliq, croma, reliancedigital. For US: amazon_us, walmart, bestbuy, target, ebay.'
        },
        country: {
          type: 'STRING',
          enum: ['IN', 'US'],
          description: 'Active shopping country code ("IN" for India, "US" for United States).'
        },
        query: {
          type: 'STRING',
          description:
            'Clean 3-8 word product search query (Brand + Model + key variant like storage/size, e.g. "Apple iPhone 15 128GB Black").'
        }
      },
      required: ['store_id', 'country', 'query']
    }
  },
  {
    name: 'fallback_web_search',
    description:
      'Hybrid fallback tool that uses Gemini Google Search Grounding (scoped to site:<store-domain>) to look up a live product price when `search_ecommerce_store` was blocked by a bot check, timed out, or returned zero results.',
    parameters: {
      type: 'OBJECT',
      properties: {
        store_id: {
          type: 'STRING',
          description: 'Target store identifier (same valid IDs as search_ecommerce_store).'
        },
        country: {
          type: 'STRING',
          enum: ['IN', 'US'],
          description: 'Active shopping country code ("IN" or "US").'
        },
        product_query: {
          type: 'STRING',
          description: 'Concise product name + key specs to look up on the store.'
        }
      },
      required: ['store_id', 'country', 'product_query']
    }
  },
  {
    name: 'compare_and_rank_prices',
    description:
      'Deterministically calculates exact savings, checks for suspicious accessory prices (<30% of baseline), and ranks all verified store offers from cheapest to most expensive. Always call this once you have gathered offers from the selected stores before giving your final answer.',
    parameters: {
      type: 'OBJECT',
      properties: {
        country: {
          type: 'STRING',
          enum: ['IN', 'US'],
          description: 'Active shopping country code ("IN" or "US").'
        },
        baseline_store_id: {
          type: 'STRING',
          description: 'Store ID of the currently viewed page (empty string if manual search).'
        },
        baseline_title: {
          type: 'STRING',
          description: 'Clean normalized product title.'
        },
        baseline_price: {
          type: 'NUMBER',
          description: 'Numeric price on the current store (omit or 0 if unknown).'
        },
        offers: {
          type: 'ARRAY',
          description: 'List of checked competitor store results.',
          items: {
            type: 'OBJECT',
            properties: {
              store_id: { type: 'STRING', description: 'Competitor store ID.' },
              status: {
                type: 'STRING',
                enum: ['found', 'not_found', 'blocked', 'error'],
                description: 'Outcome for this store.'
              },
              match_type: {
                type: 'STRING',
                enum: ['exact_match', 'variant_mismatch', 'no_match'],
                description: 'Whether the listing matches the exact product & variant.'
              },
              source: {
                type: 'STRING',
                enum: ['live_tab', 'web_fallback', 'none'],
                description: 'Where the price came from.'
              },
              title: { type: 'STRING', description: 'Matched listing title on that store.' },
              price: { type: 'NUMBER', description: 'Positive numeric price (0 if not found).' },
              url: { type: 'STRING', description: 'Direct product URL or store search URL.' },
              note: {
                type: 'STRING',
                description: 'Short note (e.g. variant difference or why not found).'
              }
            },
            required: ['store_id', 'status', 'match_type', 'source']
          }
        }
      },
      required: ['country', 'baseline_title', 'offers']
    }
  }
];

// ── 2. Shared Validation Helpers (Helpful Error Messages!) ───────────────────

function validateStoreForCountry(storeId, countryCode) {
  if (!countryCode || !COUNTRIES[countryCode]) {
    return {
      ok: false,
      error: `Invalid country "${countryCode}". Supported countries are "IN" (India) and "US" (United States).`
    };
  }

  const validStores = getStoresForCountry(countryCode);
  const validIds = validStores.map((s) => s.id);
  const store = getStoreById(storeId);

  if (!store) {
    return {
      ok: false,
      error: `Unknown store_id "${storeId}". Valid store_id values for ${countryCode} are: ${validIds.join(', ')}.`
    };
  }

  if (store.country !== countryCode) {
    return {
      ok: false,
      error: `Store "${store.name}" (${store.id}) belongs to ${store.country}, not ${countryCode}. Use one of these ${countryCode} stores instead: ${validIds.join(', ')}.`
    };
  }

  return { ok: true, store };
}

// ── 3. Tool Implementations ──────────────────────────────────────────────────

/**
 * Tool 1: get_active_product
 * Context supplies `getActiveProduct()` (wired to Chrome tab DOM extractor in extension,
 * or mockable in unit tests).
 */
async function runGetActiveProduct(_args, context) {
  if (typeof context.getActiveProduct !== 'function') {
    return {
      ok: false,
      error:
        'Active browser tab reader is unavailable in this environment. Proceed using the manual product query provided in the user prompt.'
    };
  }

  const product = await context.getActiveProduct();
  if (!product || !product.detected || !product.title) {
    return {
      ok: false,
      error:
        `The active Chrome tab (${product?.url || 'unknown URL'}) does not appear to be a supported product detail page. ` +
        'If the user provided a manual product name in the prompt, search using that instead; otherwise inform the user to open a specific product page or type a product name.'
    };
  }

  const store = product.storeId ? getStoreById(product.storeId) : null;
  return {
    ok: true,
    store_id: product.storeId || '',
    store_name: store ? store.name : 'Unknown Store',
    country: product.country || (store ? store.country : context.countryCode || 'IN'),
    title: product.title,
    price: product.price || null,
    formatted_price: product.price
      ? formatPrice(product.price, product.country || context.countryCode || 'IN')
      : null,
    mrp: product.mrp || null,
    brand: product.brand || '',
    sku: product.sku || '',
    url: product.url || '',
    image: product.image || '',
    in_stock: product.inStock !== false,
    specs: product.specs || [],
    warning:
      product.price === null
        ? 'Product title was found, but the live price could not be extracted. You can still search and compare prices across the selected competitor stores.'
        : ''
  };
}

/**
 * Tool 2: search_ecommerce_store
 * Context supplies `searchStoreTab(store, query)` which opens a background tab,
 * runs `extractSearchResultsFromDocument`, and closes the tab.
 */
async function runSearchEcommerceStore(args, context) {
  const countryCode = String(args?.country || context.countryCode || 'IN').toUpperCase();
  const storeId = String(args?.store_id || '').trim();
  const query = String(args?.query || '').trim();

  const storeCheck = validateStoreForCountry(storeId, countryCode);
  if (!storeCheck.ok) return storeCheck;
  const { store } = storeCheck;

  if (query.length < 2) {
    return {
      ok: false,
      error:
        'Search query is empty or too short. Pass a 3-8 word product query with brand and model (e.g. "Sony WH-1000XM5 Headphones").'
    };
  }

  if (context.allowedStoreIds && !context.allowedStoreIds.includes(store.id)) {
    return {
      ok: false,
      error: `Store "${store.name}" (${store.id}) was NOT selected by the user. Only search these selected stores: ${context.allowedStoreIds.join(', ')}.`
    };
  }

  if (typeof context.searchStoreTab !== 'function') {
    return {
      ok: false,
      error: `Live tab search adapter is unavailable for ${store.name}. Try calling fallback_web_search(store_id="${store.id}", country="${countryCode}", product_query="${query}") instead.`
    };
  }

  const searchUrl = store.buildSearchUrl(query);

  try {
    const result = await context.searchStoreTab(store, query);

    if (result.status === 'blocked') {
      return {
        ok: false,
        blocked: true,
        store_id: store.id,
        store_name: store.name,
        search_url: searchUrl,
        error:
          `${store.name} showed a bot/CAPTCHA verification page (${result.reason || 'blocked'}). ` +
          `Do NOT retry search_ecommerce_store for ${store.id}. ` +
          (context.enableSearchFallback
            ? `Call fallback_web_search(store_id="${store.id}", country="${countryCode}", product_query="${query}") instead.`
            : `Hybrid fallback is disabled; record ${store.id} as status="blocked" with search_url="${searchUrl}".`)
      };
    }

    if (result.status === 'timeout') {
      return {
        ok: false,
        timed_out: true,
        store_id: store.id,
        store_name: store.name,
        search_url: searchUrl,
        error:
          `${store.name} search page timed out before products finished rendering. ` +
          (context.enableSearchFallback
            ? `Call fallback_web_search(store_id="${store.id}", country="${countryCode}", product_query="${query}") instead.`
            : `Record ${store.id} as status="error" with search_url="${searchUrl}".`)
      };
    }

    const candidates = Array.isArray(result.candidates) ? result.candidates : [];
    if (candidates.length === 0) {
      return {
        ok: false,
        store_id: store.id,
        store_name: store.name,
        search_url: searchUrl,
        candidates: [],
        error:
          `${store.name} returned 0 product listings for "${query}". ` +
          'Try calling search_ecommerce_store ONCE more with a shorter query (remove color or extra specs), ' +
          (context.enableSearchFallback
            ? `or call fallback_web_search(store_id="${store.id}", country="${countryCode}", product_query="${query}").`
            : `or record ${store.id} as status="not_found".`)
      };
    }

    return {
      ok: true,
      store_id: store.id,
      store_name: store.name,
      source: 'live_tab',
      query_used: query,
      search_url: searchUrl,
      result_count: candidates.length,
      candidates: candidates.slice(0, 6).map((c, idx) => ({
        index: idx,
        title: c.title,
        price: c.price,
        formatted_price: formatPrice(c.price, countryCode),
        mrp: c.mrp || null,
        in_stock: c.inStock !== false,
        url: c.url || searchUrl
      }))
    };
  } catch (err) {
    return {
      ok: false,
      store_id: store.id,
      store_name: store.name,
      search_url: searchUrl,
      error: `Failed to search ${store.name}: ${err.message}. ${
        context.enableSearchFallback
          ? `Try fallback_web_search(store_id="${store.id}", country="${countryCode}", product_query="${query}").`
          : 'Record this store as status="error".'
      }`
    };
  }
}

/**
 * Tool 3: fallback_web_search
 * Context supplies `runWebFallback(store, query, countryCode)` backed by Gemini Google Search Grounding.
 */
async function runFallbackWebSearch(args, context) {
  const countryCode = String(args?.country || context.countryCode || 'IN').toUpperCase();
  const storeId = String(args?.store_id || '').trim();
  const productQuery = String(args?.product_query || '').trim();

  const storeCheck = validateStoreForCountry(storeId, countryCode);
  if (!storeCheck.ok) return storeCheck;
  const { store } = storeCheck;

  if (!context.enableSearchFallback) {
    return {
      ok: false,
      store_id: store.id,
      search_url: store.buildSearchUrl(productQuery || 'product'),
      error:
        'Hybrid Web Search fallback is turned off in Settings. Do not call fallback_web_search again; report this store as unavailable with its search_url.'
    };
  }

  if (productQuery.length < 2) {
    return {
      ok: false,
      error: 'product_query is too short. Pass the product brand, model, and key spec.'
    };
  }

  if (typeof context.runWebFallback !== 'function') {
    return {
      ok: false,
      error: 'Web search fallback adapter is not configured.'
    };
  }

  try {
    const res = await context.runWebFallback(store, productQuery, countryCode);
    if (!res || !res.found || !res.price) {
      return {
        ok: false,
        store_id: store.id,
        store_name: store.name,
        source: 'web_fallback',
        search_url: store.buildSearchUrl(productQuery),
        error:
          res?.reason ||
          `No verifiable live price was found on ${store.name} via Google Search. Record ${store.id} as status="not_found".`
      };
    }

    return {
      ok: true,
      store_id: store.id,
      store_name: store.name,
      source: 'web_fallback',
      match_type: res.matchType || 'exact_match',
      title: res.title,
      price: res.price,
      formatted_price: formatPrice(res.price, countryCode),
      url: res.url || store.buildSearchUrl(productQuery),
      variant_difference: res.variantDifference || '',
      note: res.reason || 'Found via Gemini Google Search Grounding.'
    };
  } catch (err) {
    return {
      ok: false,
      store_id: store.id,
      store_name: store.name,
      search_url: store.buildSearchUrl(productQuery),
      error: `Fallback web search failed for ${store.name}: ${err.message}. Record ${store.id} as status="error".`
    };
  }
}

/**
 * Tool 4: compare_and_rank_prices
 * Deterministic validation, accessory sanity guard, exact savings math, and store ranking.
 */
async function runCompareAndRankPrices(args, context) {
  const countryCode = String(args?.country || context.countryCode || 'IN').toUpperCase();
  if (!COUNTRIES[countryCode]) {
    return {
      ok: false,
      error: `Invalid country "${countryCode}". Use "IN" or "US".`
    };
  }

  const offers = Array.isArray(args?.offers) ? args.offers : null;
  if (!offers || offers.length === 0) {
    return {
      ok: false,
      error:
        'The "offers" array is empty. Pass one entry per competitor store you checked (even stores with status="not_found" or "blocked").'
    };
  }

  const baselineStore = args.baseline_store_id ? getStoreById(args.baseline_store_id) : null;
  const baselinePrice = parsePrice(args.baseline_price);
  const baseline = baselineStore
    ? {
        storeId: baselineStore.id,
        storeName: baselineStore.name,
        storeColor: baselineStore.color,
        title: String(args.baseline_title || 'Current Product'),
        price: baselinePrice,
        url: context.activeProductUrl || '',
        image: context.activeProductImage || ''
      }
    : null;

  const warnings = [];
  const normalizedOffers = [];

  for (const raw of offers) {
    const store = getStoreById(raw?.store_id);
    if (!store) {
      return {
        ok: false,
        error: `Unknown store_id "${raw?.store_id}" inside offers. Use valid ${countryCode} store IDs only.`
      };
    }

    const numericPrice = parsePrice(raw.price);
    if (raw.status === 'found' && (!numericPrice || numericPrice <= 0)) {
      return {
        ok: false,
        error: `Offer for "${store.name}" has status="found" but invalid price "${raw.price}". Provide a positive numeric price, or set status="not_found".`
      };
    }

    // Accessory / wrong-item sanity guard
    if (
      raw.status === 'found' &&
      numericPrice &&
      baselinePrice &&
      numericPrice < baselinePrice * 0.3
    ) {
      warnings.push(
        `${store.name} price (${formatPrice(numericPrice, countryCode)}) is below 30% of baseline (${formatPrice(baselinePrice, countryCode)}) — verify this is not an accessory like a case or cable.`
      );
    }

    const delta =
      numericPrice && baselinePrice
        ? formatPriceDelta(numericPrice, baselinePrice, countryCode)
        : null;

    normalizedOffers.push({
      storeId: store.id,
      storeName: store.name,
      storeColor: store.color,
      status: raw.status || (numericPrice ? 'found' : 'not_found'),
      matchType: raw.match_type || (numericPrice ? 'exact_match' : 'no_match'),
      source: raw.source || 'live_tab',
      title: String(raw.title || args.baseline_title || store.name).slice(0, 220),
      price: numericPrice,
      formattedPrice: numericPrice ? formatPrice(numericPrice, countryCode) : '—',
      delta,
      url: raw.url || store.buildSearchUrl(args.baseline_title || ''),
      note: String(raw.note || '').slice(0, 180)
    });
  }

  const summary = computeComparisonSummary(baseline, normalizedOffers);
  const country = getCountryConfig(countryCode);

  const structuredResult = {
    ok: true,
    country: countryCode,
    currency: country.currency,
    baseline_title: String(args.baseline_title || ''),
    baseline_price: baselinePrice,
    best_deal: summary.bestDeal
      ? {
          store_id: summary.bestDeal.storeId,
          store_name: summary.bestDeal.storeName,
          price: summary.bestDeal.price,
          formatted_price: formatPrice(summary.bestDeal.price, countryCode),
          is_current_store: summary.bestDeal.isCurrentStore
        }
      : null,
    savings: summary.savings
      ? {
          ...summary.savings,
          formatted_amount:
            summary.savings.amount > 0
              ? formatPrice(summary.savings.amount, countryCode)
              : formatPrice(0, countryCode)
        }
      : null,
    ranked_deals: summary.ranked,
    warnings
  };

  // Save the computed comparison table into context so the UI can render rich deal cards directly
  if (typeof context.onComparisonComputed === 'function') {
    context.onComparisonComputed(structuredResult);
  }

  return structuredResult;
}

// ── 4. Unified Tool Dispatcher ───────────────────────────────────────────────

const TOOL_HANDLERS = {
  get_active_product: runGetActiveProduct,
  search_ecommerce_store: runSearchEcommerceStore,
  fallback_web_search: runFallbackWebSearch,
  compare_and_rank_prices: runCompareAndRankPrices
};

/**
 * Executes a named tool called by the LLM, always returning a clean JSON-serializable object
 * (never throws unhandled errors so the LLM always receives a helpful error message).
 */
export async function executeTool(toolName, args = {}, context = {}) {
  const handler = TOOL_HANDLERS[toolName];
  if (!handler) {
    return {
      ok: false,
      error: `Unknown tool "${toolName}". Available tools are: ${Object.keys(TOOL_HANDLERS).join(', ')}.`
    };
  }

  try {
    return await handler(args || {}, context);
  } catch (err) {
    return {
      ok: false,
      error: `Tool "${toolName}" encountered an unexpected error: ${err?.message || String(err)}`
    };
  }
}
