import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FALLBACK_RATES,
  convertAmount,
  fetchLiveRates,
  filterCurrencies,
  formatConvertedValue,
  formatRate,
  getCrossRate,
  getCurrencyMeta,
  parseAmountInput
} from '../rates.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extRoot = path.resolve(__dirname, '..');

test('manifest.json is valid Manifest V3 and all referenced files exist', () => {
  const manifestPath = path.join(extRoot, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.name);
  assert.ok(manifest.version);
  assert.equal(manifest.action.default_popup, 'popup.html');
  assert.ok(fs.existsSync(path.join(extRoot, manifest.action.default_popup)));

  for (const iconPath of Object.values(manifest.icons)) {
    const full = path.join(extRoot, iconPath);
    assert.ok(fs.existsSync(full), `Missing icon: ${iconPath}`);
    assert.ok(fs.statSync(full).size > 0, `Empty icon: ${iconPath}`);
  }
});

test('getCrossRate computes direct, inverse, and same-currency rates accurately', () => {
  const rates = { USD: 1, EUR: 0.9, INR: 90 };
  assert.equal(getCrossRate(rates, 'USD', 'USD'), 1);
  assert.equal(getCrossRate(rates, 'USD', 'INR'), 90);
  assert.equal(getCrossRate(rates, 'EUR', 'INR'), 100);
  assert.ok(Math.abs(getCrossRate(rates, 'INR', 'EUR') - 0.01) < 1e-12);
  assert.equal(getCrossRate(rates, 'USD', 'UNKNOWN'), null);
});

test('convertAmount converts cleanly and handles invalid inputs', () => {
  const rates = { USD: 1, EUR: 0.92, JPY: 155 };
  assert.ok(Math.abs(convertAmount(100, rates, 'USD', 'EUR') - 92) < 1e-9);
  assert.ok(Math.abs(convertAmount(10, rates, 'USD', 'JPY') - 1550) < 1e-9);
  assert.equal(convertAmount(NaN, rates, 'USD', 'EUR'), null);
});

test('parseAmountInput handles commas, decimals, and empty strings', () => {
  assert.equal(parseAmountInput('1,234.56'), 1234.56);
  assert.equal(parseAmountInput('  500 '), 500);
  assert.equal(parseAmountInput('.5'), 0.5);
  assert.equal(parseAmountInput('0'), 0);
  assert.equal(parseAmountInput(''), null);
  assert.equal(parseAmountInput('.'), null);
  assert.equal(parseAmountInput('-5'), null);
});

test('formatConvertedValue respects currency decimals and small-number precision', () => {
  assert.equal(formatConvertedValue(92, 'EUR'), '92.00');
  assert.equal(formatConvertedValue(1550.4, 'JPY'), '1550');
  assert.equal(formatConvertedValue(12.3456, 'KWD'), '12.346');
  assert.equal(formatConvertedValue(0.0042, 'USD'), '0.0042');
  assert.equal(formatConvertedValue(0, 'USD'), '0');
});

test('formatRate displays sensible precision across magnitudes', () => {
  assert.equal(formatRate(85.42), '85.42');
  assert.equal(formatRate(0.011709), '0.0117');
  assert.equal(formatRate(0.000645), '0.000645');
  assert.equal(formatRate(0), '—');
});

test('filterCurrencies prioritizes exact code matches and supports symbol/name queries', () => {
  const codes = Object.keys(FALLBACK_RATES);
  const { others: inrResults } = filterCurrencies(codes, 'inr');
  assert.equal(inrResults[0].code, 'INR');

  const { others: rupeeResults } = filterCurrencies(codes, 'rupee');
  assert.ok(rupeeResults.some((c) => c.code === 'INR'));
  assert.ok(rupeeResults.some((c) => c.code === 'PKR'));

  const { others: symbolResults } = filterCurrencies(codes, '€');
  assert.equal(symbolResults[0].code, 'EUR');

  const { popular, others } = filterCurrencies(codes, '');
  assert.ok(popular.length >= 5);
  assert.ok(others.length > 0);
});

test('getCurrencyMeta falls back cleanly for uncommon ISO codes', () => {
  const meta = getCurrencyMeta('FJD');
  assert.equal(meta.code, 'FJD');
  assert.equal(meta.decimals, 2);
  assert.ok(meta.name.length > 0);
});

test('fetchLiveRates succeeds on primary provider and fails over to secondary provider', async () => {
  // Primary success
  const primaryFetch = async (url) => {
    assert.match(url, /open\.er-api\.com/);
    return {
      ok: true,
      json: async () => ({
        result: 'success',
        time_last_update_unix: 1735084800,
        rates: { USD: 1, EUR: 0.91, INR: 85.1 }
      })
    };
  };
  const res1 = await fetchLiveRates(primaryFetch);
  assert.equal(res1.provider, 'open.er-api.com');
  assert.equal(res1.rates.EUR, 0.91);
  assert.equal(res1.isFallback, false);

  // Failover to secondary
  let calls = 0;
  const failoverFetch = async (url) => {
    calls += 1;
    if (calls === 1) {
      return { ok: false, status: 503 };
    }
    assert.match(url, /api\.frankfurter\.dev/);
    return {
      ok: true,
      json: async () => ({
        base: 'USD',
        date: '2026-12-25',
        rates: { EUR: 0.93, GBP: 0.78 }
      })
    };
  };
  const res2 = await fetchLiveRates(failoverFetch);
  assert.equal(calls, 2);
  assert.equal(res2.provider, 'ECB (frankfurter.dev)');
  assert.equal(res2.rates.EUR, 0.93);
  assert.equal(res2.rates.USD, 1);
});
