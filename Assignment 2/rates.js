/**
 * QuickRate — Currency metadata, conversion math, caching, and live rate providers.
 */

export const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
export const STORAGE_KEY_RATES = 'quickrate_rates_v1';
export const STORAGE_KEY_PREFS = 'quickrate_prefs_v1';

export const POPULAR_CODES = [
  'USD', 'EUR', 'GBP', 'INR', 'JPY', 'CAD', 'AUD', 'CHF', 'CNY', 'SGD', 'AED'
];

export const CURRENCIES = [
  { code: 'USD', name: 'US Dollar', symbol: '$', flag: '🇺🇸', decimals: 2 },
  { code: 'EUR', name: 'Euro', symbol: '€', flag: '🇪🇺', decimals: 2 },
  { code: 'GBP', name: 'British Pound', symbol: '£', flag: '🇬🇧', decimals: 2 },
  { code: 'INR', name: 'Indian Rupee', symbol: '₹', flag: '🇮🇳', decimals: 2 },
  { code: 'JPY', name: 'Japanese Yen', symbol: '¥', flag: '🇯🇵', decimals: 0 },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'C$', flag: '🇨🇦', decimals: 2 },
  { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', flag: '🇦🇺', decimals: 2 },
  { code: 'CHF', name: 'Swiss Franc', symbol: 'CHF', flag: '🇨🇭', decimals: 2 },
  { code: 'CNY', name: 'Chinese Yuan', symbol: '¥', flag: '🇨🇳', decimals: 2 },
  { code: 'SGD', name: 'Singapore Dollar', symbol: 'S$', flag: '🇸🇬', decimals: 2 },
  { code: 'AED', name: 'UAE Dirham', symbol: 'د.إ', flag: '🇦🇪', decimals: 2 },
  { code: 'HKD', name: 'Hong Kong Dollar', symbol: 'HK$', flag: '🇭🇰', decimals: 2 },
  { code: 'NZD', name: 'New Zealand Dollar', symbol: 'NZ$', flag: '🇳🇿', decimals: 2 },
  { code: 'KRW', name: 'South Korean Won', symbol: '₩', flag: '🇰🇷', decimals: 0 },
  { code: 'SEK', name: 'Swedish Krona', symbol: 'kr', flag: '🇸🇪', decimals: 2 },
  { code: 'NOK', name: 'Norwegian Krone', symbol: 'kr', flag: '🇳🇴', decimals: 2 },
  { code: 'DKK', name: 'Danish Krone', symbol: 'kr', flag: '🇩🇰', decimals: 2 },
  { code: 'MXN', name: 'Mexican Peso', symbol: 'MX$', flag: '🇲🇽', decimals: 2 },
  { code: 'BRL', name: 'Brazilian Real', symbol: 'R$', flag: '🇧🇷', decimals: 2 },
  { code: 'ZAR', name: 'South African Rand', symbol: 'R', flag: '🇿🇦', decimals: 2 },
  { code: 'TRY', name: 'Turkish Lira', symbol: '₺', flag: '🇹🇷', decimals: 2 },
  { code: 'SAR', name: 'Saudi Riyal', symbol: '﷼', flag: '🇸🇦', decimals: 2 },
  { code: 'THB', name: 'Thai Baht', symbol: '฿', flag: '🇹🇭', decimals: 2 },
  { code: 'MYR', name: 'Malaysian Ringgit', symbol: 'RM', flag: '🇲🇾', decimals: 2 },
  { code: 'IDR', name: 'Indonesian Rupiah', symbol: 'Rp', flag: '🇮🇩', decimals: 0 },
  { code: 'PHP', name: 'Philippine Peso', symbol: '₱', flag: '🇵🇭', decimals: 2 },
  { code: 'VND', name: 'Vietnamese Dong', symbol: '₫', flag: '🇻🇳', decimals: 0 },
  { code: 'PLN', name: 'Polish Zloty', symbol: 'zł', flag: '🇵🇱', decimals: 2 },
  { code: 'CZK', name: 'Czech Koruna', symbol: 'Kč', flag: '🇨🇿', decimals: 2 },
  { code: 'HUF', name: 'Hungarian Forint', symbol: 'Ft', flag: '🇭🇺', decimals: 0 },
  { code: 'ILS', name: 'Israeli Shekel', symbol: '₪', flag: '🇮🇱', decimals: 2 },
  { code: 'TWD', name: 'New Taiwan Dollar', symbol: 'NT$', flag: '🇹🇼', decimals: 2 },
  { code: 'PKR', name: 'Pakistani Rupee', symbol: '₨', flag: '🇵🇰', decimals: 2 },
  { code: 'BDT', name: 'Bangladeshi Taka', symbol: '৳', flag: '🇧🇩', decimals: 2 },
  { code: 'LKR', name: 'Sri Lankan Rupee', symbol: 'Rs', flag: '🇱🇰', decimals: 2 },
  { code: 'NPR', name: 'Nepalese Rupee', symbol: 'Rs', flag: '🇳🇵', decimals: 2 },
  { code: 'EGP', name: 'Egyptian Pound', symbol: 'E£', flag: '🇪🇬', decimals: 2 },
  { code: 'NGN', name: 'Nigerian Naira', symbol: '₦', flag: '🇳🇬', decimals: 2 },
  { code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', flag: '🇰🇪', decimals: 2 },
  { code: 'ARS', name: 'Argentine Peso', symbol: 'AR$', flag: '🇦🇷', decimals: 2 },
  { code: 'CLP', name: 'Chilean Peso', symbol: 'CL$', flag: '🇨🇱', decimals: 0 },
  { code: 'COP', name: 'Colombian Peso', symbol: 'CO$', flag: '🇨🇴', decimals: 0 },
  { code: 'PEN', name: 'Peruvian Sol', symbol: 'S/', flag: '🇵🇪', decimals: 2 },
  { code: 'QAR', name: 'Qatari Riyal', symbol: 'QR', flag: '🇶🇦', decimals: 2 },
  { code: 'KWD', name: 'Kuwaiti Dinar', symbol: 'KD', flag: '🇰🇼', decimals: 3 },
  { code: 'BHD', name: 'Bahraini Dinar', symbol: 'BD', flag: '🇧🇭', decimals: 3 },
  { code: 'OMR', name: 'Omani Rial', symbol: 'OMR', flag: '🇴🇲', decimals: 3 },
  { code: 'RON', name: 'Romanian Leu', symbol: 'lei', flag: '🇷🇴', decimals: 2 },
  { code: 'BGN', name: 'Bulgarian Lev', symbol: 'лв', flag: '🇧🇬', decimals: 2 },
  { code: 'ISK', name: 'Icelandic Krona', symbol: 'kr', flag: '🇮🇸', decimals: 0 },
  { code: 'UAH', name: 'Ukrainian Hryvnia', symbol: '₴', flag: '🇺🇦', decimals: 2 },
  { code: 'RUB', name: 'Russian Ruble', symbol: '₽', flag: '🇷🇺', decimals: 2 }
];

export const CURRENCY_MAP = new Map(CURRENCIES.map((c) => [c.code, c]));

/**
 * Built-in USD-based reference rates used only when offline and no cached rates exist.
 */
export const FALLBACK_RATES = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  INR: 85.4,
  JPY: 155.0,
  CAD: 1.4,
  AUD: 1.54,
  CHF: 0.88,
  CNY: 7.25,
  SGD: 1.34,
  AED: 3.6725,
  HKD: 7.78,
  NZD: 1.7,
  KRW: 1410.0,
  SEK: 10.85,
  NOK: 11.05,
  DKK: 6.86,
  MXN: 20.2,
  BRL: 5.85,
  ZAR: 18.1,
  TRY: 34.8,
  SAR: 3.75,
  THB: 34.4,
  MYR: 4.44,
  IDR: 15900.0,
  PHP: 58.6,
  VND: 25400.0,
  PLN: 4.05,
  CZK: 23.6,
  HUF: 388.0,
  ILS: 3.68,
  TWD: 32.5,
  PKR: 278.0,
  BDT: 119.5,
  LKR: 292.0,
  NPR: 136.6,
  EGP: 49.5,
  NGN: 1640.0,
  KES: 129.0,
  ARS: 1010.0,
  CLP: 975.0,
  COP: 4380.0,
  PEN: 3.76,
  QAR: 3.64,
  KWD: 0.307,
  BHD: 0.376,
  OMR: 0.385,
  RON: 4.58,
  BGN: 1.8,
  ISK: 138.0,
  UAH: 41.5,
  RUB: 100.0
};

const displayNames =
  typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'currency' })
    : null;

/**
 * Returns metadata for any ISO 4217 currency code.
 */
export function getCurrencyMeta(code) {
  const upper = String(code || '').toUpperCase();
  if (CURRENCY_MAP.has(upper)) {
    return CURRENCY_MAP.get(upper);
  }
  let name = upper;
  if (displayNames) {
    try {
      name = displayNames.of(upper) || upper;
    } catch {
      name = upper;
    }
  }
  return {
    code: upper,
    name,
    symbol: upper,
    flag: '🏳️',
    decimals: 2
  };
}

/**
 * Computes the exchange rate from `fromCode` to `toCode` using a common-base rate table.
 */
export function getCrossRate(rates, fromCode, toCode) {
  if (!rates || typeof rates !== 'object') {
    return null;
  }
  const from = String(fromCode || '').toUpperCase();
  const to = String(toCode || '').toUpperCase();
  if (from === to) {
    return 1;
  }
  const fromRate = Number(rates[from]);
  const toRate = Number(rates[to]);
  if (!Number.isFinite(fromRate) || !Number.isFinite(toRate) || fromRate <= 0 || toRate <= 0) {
    return null;
  }
  return toRate / fromRate;
}

/**
 * Converts `amount` from `fromCode` to `toCode`.
 */
export function convertAmount(amount, rates, fromCode, toCode) {
  if (!Number.isFinite(amount)) {
    return null;
  }
  const rate = getCrossRate(rates, fromCode, toCode);
  if (rate === null) {
    return null;
  }
  return amount * rate;
}

/**
 * Parses a user-entered numeric string forgivingly (strips commas/spaces).
 * Returns `null` if empty or invalid.
 */
export function parseAmountInput(raw) {
  if (raw === null || raw === undefined) {
    return null;
  }
  const cleaned = String(raw).replace(/[,\s]/g, '').trim();
  if (cleaned === '' || cleaned === '.' || cleaned === '-') {
    return null;
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) {
    return null;
  }
  return num;
}

/**
 * Formats a converted value for display inside an editable input field.
 * Preserves precision for very small values while respecting currency decimal conventions.
 */
export function formatConvertedValue(value, currencyCode) {
  if (!Number.isFinite(value)) {
    return '';
  }
  if (value === 0) {
    return '0';
  }
  const meta = getCurrencyMeta(currencyCode);
  const abs = Math.abs(value);

  let maxDecimals = meta.decimals;
  if (abs < 0.01) {
    maxDecimals = 6;
  } else if (abs < 1 && maxDecimals < 4) {
    maxDecimals = 4;
  }

  const fixed = value.toFixed(maxDecimals);
  // Trim trailing zeros only if precision was expanded beyond currency default
  if (maxDecimals > meta.decimals) {
    return fixed.replace(/\.?0+$/, '');
  }
  return fixed;
}

/**
 * Formats an exchange rate for the unit rate banner (e.g., "85.42" or "0.01171").
 */
export function formatRate(rate) {
  if (!Number.isFinite(rate) || rate <= 0) {
    return '—';
  }
  if (rate >= 1000) {
    return rate.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (rate >= 1) {
    return rate.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  }
  if (rate >= 0.01) {
    return rate.toFixed(4);
  }
  return rate.toFixed(6).replace(/0+$/, '');
}

/**
 * Filters and orders currencies for the searchable currency picker.
 */
export function filterCurrencies(availableCodes, query = '') {
  const q = String(query || '').trim().toLowerCase();
  const items = availableCodes.map((code) => getCurrencyMeta(code));

  if (!q) {
    const popularSet = new Set(POPULAR_CODES);
    const popular = POPULAR_CODES.filter((c) => availableCodes.includes(c)).map((c) =>
      getCurrencyMeta(c)
    );
    const others = items
      .filter((item) => !popularSet.has(item.code))
      .sort((a, b) => a.code.localeCompare(b.code));
    return { popular, others };
  }

  const scored = [];
  for (const item of items) {
    const code = item.code.toLowerCase();
    const name = item.name.toLowerCase();
    const symbol = item.symbol.toLowerCase();

    let score = 0;
    if (code === q) score = 100;
    else if (code.startsWith(q)) score = 80;
    else if (symbol === q) score = 70;
    else if (name.startsWith(q)) score = 60;
    else if (name.includes(` ${q}`)) score = 50;
    else if (code.includes(q) || name.includes(q) || symbol.includes(q)) score = 30;

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.code.localeCompare(b.item.code));
  return { popular: [], others: scored.map((s) => s.item) };
}

/**
 * Fetches live USD-based rates from free, keyless public providers with failover.
 */
export async function fetchLiveRates(fetchImpl = globalThis.fetch) {
  const providers = [
    {
      name: 'open.er-api.com',
      url: 'https://open.er-api.com/v6/latest/USD',
      parse: (data) => {
        if (!data || data.result !== 'success' || !data.rates || typeof data.rates !== 'object') {
          throw new Error('Unexpected response from open.er-api.com');
        }
        return {
          base: 'USD',
          rates: { ...data.rates, USD: 1 },
          updatedAt: data.time_last_update_unix
            ? data.time_last_update_unix * 1000
            : Date.now(),
          fetchedAt: Date.now(),
          provider: 'open.er-api.com',
          isFallback: false
        };
      }
    },
    {
      name: 'api.frankfurter.dev',
      url: 'https://api.frankfurter.dev/v1/latest?base=USD',
      parse: (data) => {
        if (!data || !data.rates || typeof data.rates !== 'object') {
          throw new Error('Unexpected response from api.frankfurter.dev');
        }
        const parsedDate = data.date ? Date.parse(`${data.date}T00:00:00Z`) : Date.now();
        return {
          base: 'USD',
          rates: { ...FALLBACK_RATES, ...data.rates, USD: 1 },
          updatedAt: Number.isFinite(parsedDate) ? parsedDate : Date.now(),
          fetchedAt: Date.now(),
          provider: 'ECB (frankfurter.dev)',
          isFallback: false
        };
      }
    }
  ];

  let lastError = null;
  for (const provider of providers) {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 7000) : null;
      try {
        const res = await fetchImpl(provider.url, {
          signal: controller ? controller.signal : undefined,
          cache: 'no-store'
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} from ${provider.name}`);
        }
        const data = await res.json();
        return provider.parse(data);
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error('Unable to reach exchange rate providers');
}

/**
 * Storage helpers with automatic fallback to localStorage outside Chrome extension runtime.
 */
export async function storageGet(key) {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    return new Promise((resolve) => {
      chrome.storage.local.get([key], (result) => {
        resolve(result ? result[key] : undefined);
      });
    });
  }
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

export async function storageSet(key, value) {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [key]: value }, () => resolve());
    });
  }
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota/availability errors in non-extension contexts
  }
}

/**
 * Loads exchange rates using cache-first with background/forced refresh and offline fallback.
 */
export async function loadRates({ forceRefresh = false, fetchImpl = globalThis.fetch } = {}) {
  const cached = await storageGet(STORAGE_KEY_RATES);
  const now = Date.now();
  const isFresh =
    cached &&
    cached.rates &&
    typeof cached.fetchedAt === 'number' &&
    now - cached.fetchedAt < CACHE_TTL_MS;

  if (!forceRefresh && isFresh) {
    return { ...cached, fromCache: true };
  }

  try {
    const live = await fetchLiveRates(fetchImpl);
    await storageSet(STORAGE_KEY_RATES, live);
    return { ...live, fromCache: false };
  } catch {
    if (cached && cached.rates) {
      return { ...cached, fromCache: true, stale: true };
    }
    return {
      base: 'USD',
      rates: { ...FALLBACK_RATES },
      updatedAt: null,
      fetchedAt: null,
      provider: 'Offline reference',
      isFallback: true,
      fromCache: false
    };
  }
}
