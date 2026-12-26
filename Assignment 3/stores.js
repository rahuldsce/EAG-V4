/**
 * PriceScout Agent — Country & E-commerce Store Registry.
 * Supports India (IN / INR) and United States (US / USD) with automatic
 * region detection from the active browser tab and user override support.
 */

export const COUNTRIES = {
  IN: {
    code: 'IN',
    name: 'India',
    flag: '🇮🇳',
    currency: 'INR',
    symbol: '₹',
    locale: 'en-IN'
  },
  US: {
    code: 'US',
    name: 'United States',
    flag: '🇺🇸',
    currency: 'USD',
    symbol: '$',
    locale: 'en-US'
  }
};

export const DEFAULT_COUNTRY = 'IN';

export const STORES = [
  // ── India (IN) ──────────────────────────────────────────────
  {
    id: 'amazon_in',
    name: 'Amazon.in',
    shortName: 'Amazon',
    country: 'IN',
    domain: 'amazon.in',
    hostPatterns: ['amazon.in', 'www.amazon.in', 'm.amazon.in'],
    color: '#FF9900',
    defaultEnabled: true,
    buildSearchUrl: (query) =>
      `https://www.amazon.in/s?k=${encodeURIComponent(query)}`,
    isProductUrl: (url) =>
      /amazon\.in\/(?:.*\/)?(?:dp|gp\/product)\/[A-Z0-9]{10}/i.test(url)
  },
  {
    id: 'flipkart',
    name: 'Flipkart',
    shortName: 'Flipkart',
    country: 'IN',
    domain: 'flipkart.com',
    hostPatterns: ['flipkart.com', 'www.flipkart.com', 'dl.flipkart.com'],
    color: '#2874F0',
    defaultEnabled: true,
    buildSearchUrl: (query) =>
      `https://www.flipkart.com/search?q=${encodeURIComponent(query)}`,
    isProductUrl: (url) => /flipkart\.com\/.+\/p\/itm/i.test(url)
  },
  {
    id: 'tatacliq',
    name: 'Tata CLiQ',
    shortName: 'Tata CLiQ',
    country: 'IN',
    domain: 'tatacliq.com',
    hostPatterns: ['tatacliq.com', 'www.tatacliq.com'],
    color: '#DA1C5C',
    defaultEnabled: true,
    buildSearchUrl: (query) =>
      `https://www.tatacliq.com/search/?searchCategory=all&text=${encodeURIComponent(query)}`,
    isProductUrl: (url) => /tatacliq\.com\/.+\/p-mp\d+/i.test(url)
  },
  {
    id: 'croma',
    name: 'Croma',
    shortName: 'Croma',
    country: 'IN',
    domain: 'croma.com',
    hostPatterns: ['croma.com', 'www.croma.com'],
    color: '#00B19D',
    defaultEnabled: true,
    buildSearchUrl: (query) =>
      `https://www.croma.com/searchB?q=${encodeURIComponent(query)}%3Arelevance&text=${encodeURIComponent(query)}`,
    isProductUrl: (url) => /croma\.com\/.+\/p\/\d+/i.test(url)
  },
  {
    id: 'reliancedigital',
    name: 'Reliance Digital',
    shortName: 'Reliance',
    country: 'IN',
    domain: 'reliancedigital.in',
    hostPatterns: ['reliancedigital.in', 'www.reliancedigital.in'],
    color: '#E42529',
    defaultEnabled: false,
    buildSearchUrl: (query) =>
      `https://www.reliancedigital.in/search?q=${encodeURIComponent(query)}:relevance`,
    isProductUrl: (url) => /reliancedigital\.in\/.+\/p\/\d+/i.test(url)
  },

  // ── United States (US) ──────────────────────────────────────
  {
    id: 'amazon_us',
    name: 'Amazon.com',
    shortName: 'Amazon',
    country: 'US',
    domain: 'amazon.com',
    hostPatterns: ['amazon.com', 'www.amazon.com', 'm.amazon.com'],
    color: '#FF9900',
    defaultEnabled: true,
    buildSearchUrl: (query) =>
      `https://www.amazon.com/s?k=${encodeURIComponent(query)}`,
    isProductUrl: (url) =>
      /amazon\.com\/(?:.*\/)?(?:dp|gp\/product)\/[A-Z0-9]{10}/i.test(url)
  },
  {
    id: 'walmart',
    name: 'Walmart',
    shortName: 'Walmart',
    country: 'US',
    domain: 'walmart.com',
    hostPatterns: ['walmart.com', 'www.walmart.com'],
    color: '#0071DC',
    defaultEnabled: true,
    buildSearchUrl: (query) =>
      `https://www.walmart.com/search?q=${encodeURIComponent(query)}`,
    isProductUrl: (url) => /walmart\.com\/ip\//i.test(url)
  },
  {
    id: 'bestbuy',
    name: 'Best Buy',
    shortName: 'Best Buy',
    country: 'US',
    domain: 'bestbuy.com',
    hostPatterns: ['bestbuy.com', 'www.bestbuy.com'],
    color: '#0046BE',
    defaultEnabled: true,
    buildSearchUrl: (query) =>
      `https://www.bestbuy.com/site/searchpage.jsp?st=${encodeURIComponent(query)}`,
    isProductUrl: (url) => /bestbuy\.com\/site\/.+\/\d+\.p/i.test(url)
  },
  {
    id: 'target',
    name: 'Target',
    shortName: 'Target',
    country: 'US',
    domain: 'target.com',
    hostPatterns: ['target.com', 'www.target.com'],
    color: '#CC0000',
    defaultEnabled: true,
    buildSearchUrl: (query) =>
      `https://www.target.com/s?searchTerm=${encodeURIComponent(query)}`,
    isProductUrl: (url) => /target\.com\/p\//i.test(url)
  },
  {
    id: 'ebay',
    name: 'eBay',
    shortName: 'eBay',
    country: 'US',
    domain: 'ebay.com',
    hostPatterns: ['ebay.com', 'www.ebay.com'],
    color: '#E53238',
    defaultEnabled: false,
    buildSearchUrl: (query) =>
      `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(query)}&LH_BIN=1&LH_ItemCondition=1000`,
    isProductUrl: (url) => /ebay\.com\/itm\//i.test(url)
  }
];

export function getCountryConfig(countryCode) {
  return COUNTRIES[countryCode] || COUNTRIES[DEFAULT_COUNTRY];
}

export function getStoresForCountry(countryCode) {
  const code = COUNTRIES[countryCode] ? countryCode : DEFAULT_COUNTRY;
  return STORES.filter((store) => store.country === code);
}

export function getStoreById(storeId) {
  return STORES.find((store) => store.id === storeId) || null;
}

export function getDefaultSelectedStoreIds(countryCode) {
  return getStoresForCountry(countryCode)
    .filter((s) => s.defaultEnabled)
    .map((s) => s.id);
}

/**
 * Detects store and country from a browser tab URL.
 * Returns { store, country, isProductPage } or { store: null, country: null, isProductPage: false }.
 */
export function detectStoreFromUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { store: null, country: null, isProductPage: false };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { store: null, country: null, isProductPage: false };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { store: null, country: null, isProductPage: false };
  }

  const host = parsed.hostname.toLowerCase();

  for (const store of STORES) {
    const matched = store.hostPatterns.some(
      (pattern) => host === pattern || host.endsWith(`.${pattern}`)
    );
    if (matched) {
      return {
        store,
        country: store.country,
        isProductPage: store.isProductUrl(rawUrl)
      };
    }
  }

  // Generic TLD hint for other Indian/US shopping sites
  if (host.endsWith('.in') || host.endsWith('.co.in')) {
    return { store: null, country: 'IN', isProductPage: false };
  }

  return { store: null, country: null, isProductPage: false };
}
