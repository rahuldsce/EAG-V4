/**
 * PriceScout Agent — Price parsing, formatting, and comparison math utilities.
 */

import { getCountryConfig } from './stores.js';

/**
 * Parses a currency string (e.g. "₹69,900", "Rs. 1,29,990.00", "$1,199.99", "US $799")
 * into a positive finite number, or null if unparseable.
 */
export function parsePrice(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }
  if (!raw || typeof raw !== 'string') return null;

  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  // Match first reasonable monetary figure (handles Indian 1,29,990 and US 1,299.99)
  const match = cleaned.match(
    /(?:₹|Rs\.?|INR|\$|USD)?\s*([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/i
  );
  if (!match) return null;

  const numeric = Number(match[1].replace(/,/g, ''));
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return Math.round(numeric * 100) / 100;
}

/**
 * Formats a numeric price for India (INR ₹) or US (USD $).
 */
export function formatPrice(amount, countryCode = 'IN') {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    return '—';
  }
  const cfg = getCountryConfig(countryCode);
  const hasCents = countryCode === 'US' || Math.round(amount) !== amount;

  try {
    return new Intl.NumberFormat(cfg.locale, {
      style: 'currency',
      currency: cfg.currency,
      minimumFractionDigits: hasCents ? 2 : 0,
      maximumFractionDigits: hasCents ? 2 : 0
    }).format(amount);
  } catch {
    return `${cfg.symbol}${amount.toFixed(hasCents ? 2 : 0)}`;
  }
}

/**
 * Formats signed price difference relative to the baseline store price.
 * Negative diff means cheaper than baseline (savings).
 */
export function formatPriceDelta(candidatePrice, baselinePrice, countryCode = 'IN') {
  if (
    typeof candidatePrice !== 'number' ||
    !Number.isFinite(candidatePrice) ||
    typeof baselinePrice !== 'number' ||
    !Number.isFinite(baselinePrice) ||
    baselinePrice <= 0
  ) {
    return null;
  }

  const diff = Math.round((candidatePrice - baselinePrice) * 100) / 100;
  const pct = Math.round((Math.abs(diff) / baselinePrice) * 1000) / 10;

  if (Math.abs(diff) < 0.01) {
    return {
      diff: 0,
      pct: 0,
      direction: 'same',
      label: 'Same price'
    };
  }

  const absFormatted = formatPrice(Math.abs(diff), countryCode);
  if (diff < 0) {
    return {
      diff,
      pct,
      direction: 'cheaper',
      label: `Save ${absFormatted} (${pct}%)`
    };
  }

  return {
    diff,
    pct,
    direction: 'pricier',
    label: `+${absFormatted} (+${pct}%)`
  };
}

/**
 * Normalizes a potentially relative URL against a base store domain.
 */
export function normalizeStoreUrl(href, domain) {
  if (!href || typeof href !== 'string') return '';
  const trimmed = href.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/')) return `https://www.${domain}${trimmed}`;
  return `https://www.${domain}/${trimmed}`;
}

/**
 * Computes ranking and best-deal summary across baseline + compared store results.
 * Only exact matches (or baseline) are eligible to be crowned "Best Deal";
 * variant_mismatch entries are shown clearly with a caveat and ranked below exact matches.
 */
export function computeComparisonSummary(baseline, storeResults = []) {
  const entries = [];

  if (baseline && baseline.storeId && typeof baseline.price === 'number' && baseline.price > 0) {
    entries.push({
      storeId: baseline.storeId,
      storeName: baseline.storeName,
      storeColor: baseline.storeColor,
      isCurrentStore: true,
      status: 'current',
      matchType: 'exact_match',
      source: 'active_tab',
      title: baseline.title,
      price: baseline.price,
      mrp: baseline.mrp || null,
      url: baseline.url || '',
      image: baseline.image || '',
      rating: baseline.rating || null,
      inStock: baseline.inStock !== false,
      note: 'Currently viewing'
    });
  }

  for (const r of storeResults) {
    entries.push({
      ...r,
      isCurrentStore: false
    });
  }

  const exactPriced = entries.filter(
    (e) =>
      (e.isCurrentStore || e.matchType === 'exact_match') &&
      typeof e.price === 'number' &&
      e.price > 0 &&
      e.inStock !== false
  );

  exactPriced.sort((a, b) => a.price - b.price);
  const bestDeal = exactPriced[0] || null;

  const baselinePrice =
    baseline && typeof baseline.price === 'number' && baseline.price > 0
      ? baseline.price
      : null;

  let savings = null;
  if (bestDeal && baselinePrice) {
    const diff = Math.round((baselinePrice - bestDeal.price) * 100) / 100;
    const pct = Math.round((diff / baselinePrice) * 1000) / 10;
    savings = {
      amount: diff > 0 ? diff : 0,
      pct: diff > 0 ? pct : 0,
      isCurrentCheapest: bestDeal.isCurrentStore || diff <= 0.01,
      bestStoreId: bestDeal.storeId,
      bestStoreName: bestDeal.storeName,
      bestPrice: bestDeal.price
    };
  } else if (bestDeal) {
    savings = {
      amount: 0,
      pct: 0,
      isCurrentCheapest: false,
      bestStoreId: bestDeal.storeId,
      bestStoreName: bestDeal.storeName,
      bestPrice: bestDeal.price
    };
  }

  // Sort display list: exact matches by ascending price -> variant mismatches by price -> other statuses
  const rankBucket = (entry) => {
    if ((entry.isCurrentStore || entry.matchType === 'exact_match') && entry.price > 0) return 0;
    if (entry.matchType === 'variant_mismatch' && entry.price > 0) return 1;
    if (entry.status === 'not_found') return 2;
    return 3;
  };

  const ranked = [...entries].sort((a, b) => {
    const bucketDiff = rankBucket(a) - rankBucket(b);
    if (bucketDiff !== 0) return bucketDiff;
    const priceA = typeof a.price === 'number' && a.price > 0 ? a.price : Number.POSITIVE_INFINITY;
    const priceB = typeof b.price === 'number' && b.price > 0 ? b.price : Number.POSITIVE_INFINITY;
    return priceA - priceB;
  });

  return {
    ranked,
    bestDeal,
    savings
  };
}
