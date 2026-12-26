import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractActiveProductFromDocument,
  extractSearchResultsFromDocument
} from '../extractors.js';

function makeMockElement({ text = '', attrs = {}, childrenBySelector = {} } = {}) {
  return {
    textContent: text,
    innerText: text,
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    querySelector: (sel) => childrenBySelector[sel] || null,
    querySelectorAll: (sel) => childrenBySelector[sel] || []
  };
}

test('extractActiveProductFromDocument reads Amazon.in product details and ASIN', () => {
  const map = {
    '#productTitle': makeMockElement({ text: '  Apple iPhone 15 (128 GB) - Black  ' }),
    '#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen': makeMockElement({
      text: '₹69,900.00'
    }),
    '#corePriceDisplay_desktop_feature_div .basisPrice .a-offscreen': makeMockElement({
      text: '₹79,900.00'
    }),
    '#bylineInfo': makeMockElement({ text: 'Visit the Apple Store' }),
    '#landingImage': makeMockElement({ attrs: { 'data-old-hires': 'https://img.example/iphone.jpg' } }),
    '#availability span': makeMockElement({ text: 'In stock' })
  };

  const doc = {
    location: { href: 'https://www.amazon.in/Apple-iPhone-15/dp/B0CHX1W1XY' },
    title: 'Amazon.in: Apple iPhone 15',
    querySelector: (sel) => map[sel] || null,
    querySelectorAll: () => []
  };

  const product = extractActiveProductFromDocument('amazon_in', doc);
  assert.equal(product.detected, true);
  assert.equal(product.title, 'Apple iPhone 15 (128 GB) - Black');
  assert.equal(product.price, 69900);
  assert.equal(product.mrp, 79900);
  assert.equal(product.brand, 'Apple');
  assert.equal(product.sku, 'B0CHX1W1XY');
  assert.equal(product.inStock, true);
});

test('extractSearchResultsFromDocument honestly detects CAPTCHA / bot checks', () => {
  const doc = {
    location: { href: 'https://www.amazon.in/s?k=iphone', origin: 'https://www.amazon.in' },
    title: 'Robot Check',
    body: { innerText: 'Enter the characters you see below to verify you are human.' },
    querySelector: (sel) => (sel.includes('validateCaptcha') ? {} : null),
    querySelectorAll: () => []
  };

  const res = extractSearchResultsFromDocument('amazon_in', 8, doc);
  assert.equal(res.status, 'blocked');
  assert.equal(res.candidates.length, 0);
  assert.match(res.reason, /verification|bot/i);
});

test('extractSearchResultsFromDocument parses Flipkart search result cards', () => {
  const link = makeMockElement({
    text: 'APPLE iPhone 15 (Black, 128 GB)',
    attrs: { href: '/apple-iphone-15/p/itm6ac6485515ae4' }
  });
  const price = makeMockElement({ text: '₹65,499' });
  const card = makeMockElement({
    text: 'APPLE iPhone 15 (Black, 128 GB) ₹65,499',
    attrs: { 'data-id': 'MOBGTAGP' },
    childrenBySelector: {
      'a[href*="/p/"]': link,
      'div.KzDlHZ, div._4rR01T, a.wjcEIp, a.WKTcLC, a.IRpwTa, a.s1Q9rs': link,
      'div.Nx9bqj, div._30jeq3': price
    }
  });

  const doc = {
    location: { href: 'https://www.flipkart.com/search?q=iphone', origin: 'https://www.flipkart.com' },
    title: 'Iphone - Buy Products Online at Best Price in India - Flipkart.com',
    body: { innerText: 'Showing 1 - 24 of 120 results' },
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === 'div[data-id]' ? [card] : [])
  };

  const res = extractSearchResultsFromDocument('flipkart', 8, doc);
  assert.equal(res.status, 'ok');
  assert.equal(res.candidates.length, 1);
  assert.equal(res.candidates[0].price, 65499);
  assert.equal(
    res.candidates[0].url,
    'https://www.flipkart.com/apple-iphone-15/p/itm6ac6485515ae4'
  );
});
