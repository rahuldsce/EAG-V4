/**
 * PriceScout Agent — Self-contained DOM extractors for Chrome `scripting.executeScript`.
 *
 * IMPORTANT: Functions injected via `chrome.scripting.executeScript({ func })` are serialized
 * into the target page's isolated world and CANNOT reference module-level imports or closures.
 * Therefore `extractActiveProductFromDocument` and `extractSearchResultsFromDocument` are
 * completely self-contained.
 */

/**
 * Extracts structured product details from the currently open e-commerce product page.
 * Can be called directly in unit tests (with a DOM document passed as 2nd arg) or injected
 * into a live tab via `chrome.scripting.executeScript({ func, args: [storeId] })`.
 */
export function extractActiveProductFromDocument(storeId, docArg) {
  const doc = docArg || document;
  const url = (doc.location && doc.location.href) || (typeof location !== 'undefined' ? location.href : '');

  const cleanText = (str) =>
    String(str || '')
      .replace(/\u200e|\u200f|\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const textOf = (selector) => {
    try {
      const el = doc.querySelector(selector);
      return el ? cleanText(el.textContent) : '';
    } catch {
      return '';
    }
  };

  const firstText = (selectors) => {
    for (const sel of selectors) {
      const val = textOf(sel);
      if (val) return val;
    }
    return '';
  };

  const firstAttr = (selectors, attr) => {
    for (const sel of selectors) {
      try {
        const el = doc.querySelector(sel);
        const val = el && el.getAttribute(attr);
        if (val && val.trim()) return val.trim();
      } catch {
        // ignore invalid selector
      }
    }
    return '';
  };

  const parseNum = (raw) => {
    if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
    if (!raw || typeof raw !== 'string') return null;
    const m = raw
      .replace(/\s+/g, ' ')
      .match(/(?:₹|Rs\.?|INR|\$|USD)?\s*([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/i);
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ''));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
  };

  // Layer 1: JSON-LD Product schema
  const ld = {
    title: '',
    price: null,
    currency: '',
    brand: '',
    sku: '',
    gtin: '',
    image: '',
    rating: null,
    inStock: true
  };

  const inspectLdNode = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(inspectLdNode);
      return;
    }
    if (Array.isArray(node['@graph'])) {
      inspectLdNode(node['@graph']);
    }
    const rawType = node['@type'];
    const types = Array.isArray(rawType) ? rawType : [rawType];
    const isProduct = types.some((t) => typeof t === 'string' && t.toLowerCase().includes('product'));
    if (!isProduct) return;

    if (!ld.title && typeof node.name === 'string') ld.title = cleanText(node.name);
    if (!ld.brand) {
      if (typeof node.brand === 'string') ld.brand = cleanText(node.brand);
      else if (node.brand && typeof node.brand.name === 'string') ld.brand = cleanText(node.brand.name);
    }
    if (!ld.sku && (node.sku || node.mpn)) ld.sku = cleanText(node.sku || node.mpn);
    if (!ld.gtin) {
      const gtin = node.gtin13 || node.gtin14 || node.gtin12 || node.gtin || node.isbn;
      if (gtin) ld.gtin = cleanText(gtin);
    }
    if (!ld.image && node.image) {
      if (typeof node.image === 'string') ld.image = node.image;
      else if (Array.isArray(node.image) && typeof node.image[0] === 'string') ld.image = node.image[0];
      else if (node.image && typeof node.image.url === 'string') ld.image = node.image.url;
    }
    if (ld.rating === null && node.aggregateRating && node.aggregateRating.ratingValue) {
      const r = Number(node.aggregateRating.ratingValue);
      if (Number.isFinite(r) && r > 0 && r <= 5) ld.rating = Math.round(r * 10) / 10;
    }
    const offers = Array.isArray(node.offers) ? node.offers[0] : node.offers;
    if (offers && typeof offers === 'object') {
      const p = parseNum(offers.price ?? offers.lowPrice ?? offers.highPrice);
      if (ld.price === null && p) ld.price = p;
      if (!ld.currency && typeof offers.priceCurrency === 'string') {
        ld.currency = offers.priceCurrency.toUpperCase();
      }
      if (typeof offers.availability === 'string' && /outofstock/i.test(offers.availability)) {
        ld.inStock = false;
      }
    }
  };

  try {
    const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
    for (const s of scripts) {
      try {
        const parsed = JSON.parse(s.textContent || '');
        inspectLdNode(parsed);
      } catch {
        // skip malformed JSON-LD block
      }
    }
  } catch {
    // ignore
  }

  // Layer 2: Store-specific DOM selectors
  let title = '';
  let price = null;
  let mrp = null;
  let brand = ld.brand;
  let sku = ld.sku;
  let image = ld.image;
  let rating = ld.rating;
  let inStock = ld.inStock;
  const specs = [];

  if (storeId === 'amazon_in' || storeId === 'amazon_us') {
    title = firstText(['#productTitle', '#title span', 'h1.a-size-large']);
    const priceText = firstText([
      '#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen',
      '#corePrice_feature_div .a-price .a-offscreen',
      '#corePriceDisplay_desktop_feature_div .a-price .a-offscreen',
      '.apexPriceToPay .a-offscreen',
      '#priceblock_dealprice',
      '#priceblock_ourprice',
      '#price_inside_buybox',
      '#newBuyBoxPrice',
      '.a-price .a-offscreen'
    ]);
    price = parseNum(priceText);
    const mrpText = firstText([
      '#corePriceDisplay_desktop_feature_div .basisPrice .a-offscreen',
      '.a-price.a-text-price .a-offscreen'
    ]);
    mrp = parseNum(mrpText);
    if (!brand) {
      brand = firstText(['#bylineInfo', '#brand'])
        .replace(/^(Visit the |Brand:\s*)/i, '')
        .replace(/\s*Store$/i, '')
        .trim();
    }
    const asinMatch = url.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
    if (!sku && asinMatch) sku = asinMatch[1].toUpperCase();
    if (!image) {
      image =
        firstAttr(['#landingImage', '#imgBlkFront', '#main-image'], 'data-old-hires') ||
        firstAttr(['#landingImage', '#imgBlkFront', '#main-image'], 'src');
    }
    if (rating === null) {
      const rText = firstText(['#acrPopover span.a-size-base', '#acrPopover .a-icon-alt']);
      const rm = rText.match(/([0-5](?:\.[0-9])?)/);
      if (rm) rating = Number(rm[1]);
    }
    const avail = firstText(['#availability span', '#availability']);
    if (/currently unavailable|out of stock/i.test(avail)) inStock = false;

    // Capture selected Amazon variation pills (size, color, storage, style)
    try {
      const selNodes = doc.querySelectorAll(
        '#twister .selection, #twisterContainer .selection, #productOverview_feature_div tr'
      );
      for (const node of selNodes) {
        const t = cleanText(node.textContent);
        if (t && t.length <= 120) specs.push(t);
        if (specs.length >= 8) break;
      }
    } catch {
      // ignore
    }
  } else if (storeId === 'flipkart') {
    title = firstText(['span.VU-ZEz', 'span.B_NuCI', 'h1.yhB1nd', 'h1._6EBuvT', 'h1']);
    const priceText = firstText([
      'div.Nx9bqj.CxhGGd',
      'div._30jeq3._16Jk6d',
      'div.Nx9bqj',
      'div._30jeq3'
    ]);
    price = parseNum(priceText);
    const mrpText = firstText(['div.yRaY8j.A6\\+E6v', 'div._3I9_wc._2p6lqe', 'div.yRaY8j']);
    mrp = parseNum(mrpText);
    if (!image) {
      image = firstAttr(['img.DByuf4', 'img._396cs4', 'img._2r_T1I'], 'src');
    }
    if (rating === null) {
      const rText = firstText(['div.XQDdHH', 'div._3LWZlK']);
      const rm = rText.match(/([0-5](?:\.[0-9])?)/);
      if (rm) rating = Number(rm[1]);
    }
    const bodySnippet = firstText(['div.Z8JjpR', 'div._16FRp0']);
    if (/sold out|currently out of stock/i.test(bodySnippet)) inStock = false;

    try {
      const highlightNodes = doc.querySelectorAll('li._7eSDEz, li._21Ahn-');
      for (const li of highlightNodes) {
        const t = cleanText(li.textContent);
        if (t && t.length <= 120) specs.push(t);
        if (specs.length >= 6) break;
      }
    } catch {
      // ignore
    }
  } else if (storeId === 'tatacliq') {
    title = firstText([
      'h1[class*="ProductDetailsMainCard__productName"]',
      'h1[class*="productName"]',
      'h1'
    ]);
    const priceText = firstText([
      '[class*="ProductDetailsMainCard__price"]',
      '[class*="ProductPrice"]',
      'h3'
    ]);
    price = parseNum(priceText);
    if (!brand) {
      brand = firstText(['[class*="ProductDetailsMainCard__brandName"]', '[class*="brandName"]']);
    }
  } else if (storeId === 'croma') {
    title = firstText(['h1.pd-title', 'h1.pdp-title', 'h1']);
    price = parseNum(firstText(['#pdp-product-price', '.new-price .amount', '.pdpPrice']));
    mrp = parseNum(firstText(['#old-price', '.old-price .amount']));
  } else if (storeId === 'reliancedigital') {
    title = firstText(['h1.pdp__title', 'h1']);
    price = parseNum(firstText(['.pdp__offerPrice', '[class*="offerPrice"]', '[class*="price"]']));
  } else if (storeId === 'walmart') {
    title = firstText(['h1[itemprop="name"]', 'h1#main-title', 'h1']);
    price = parseNum(
      firstText(['span[itemprop="price"]', '[data-testid="price-wrap"] span', '[data-automation-id="product-price"]'])
    );
  } else if (storeId === 'bestbuy') {
    title = firstText(['.sku-title h1', 'h1.heading-5', 'h1']);
    price = parseNum(
      firstText([
        '.priceView-hero-price.priceView-customer-price span[aria-hidden="true"]',
        '[data-testid="customer-price"] span',
        '.priceView-customer-price span'
      ])
    );
    if (!sku) sku = firstText(['.sku .product-data-value', '.model .product-data-value']);
  } else if (storeId === 'target') {
    title = firstText(['h1[data-test="product-title"]', 'h1#pdp-product-title-id', 'h1']);
    price = parseNum(firstText(['[data-test="product-price"]', 'span[data-test="product-price"]']));
  } else if (storeId === 'ebay') {
    title = firstText(['h1.x-item-title__mainTitle span', 'h1.x-item-title__mainTitle', 'h1']);
    price = parseNum(firstText(['.x-price-primary span.ux-textspans', '.x-price-primary']));
  }

  // Layer 3: Fallbacks from JSON-LD, OpenGraph, and generic DOM
  if (!title) {
    title =
      ld.title ||
      firstAttr(['meta[property="og:title"]', 'meta[name="twitter:title"]'], 'content') ||
      firstText(['h1']) ||
      cleanText(doc.title || '');
  }
  if (price === null) {
    price =
      ld.price ||
      parseNum(
        firstAttr(
          [
            'meta[property="product:price:amount"]',
            'meta[property="og:price:amount"]',
            'meta[name="twitter:data1"]'
          ],
          'content'
        )
      );
  }
  if (!image) {
    image = firstAttr(['meta[property="og:image"]', 'meta[name="twitter:image"]'], 'content');
  }

  // Filter out obviously non-product home/search titles if no price and no JSON-LD product found
  const isLikelyProduct = Boolean(
    title &&
      title.length >= 6 &&
      (price !== null || ld.title || specs.length > 0)
  );

  return {
    detected: isLikelyProduct,
    storeId: storeId || null,
    url,
    title: cleanText(title).slice(0, 260),
    price,
    mrp: mrp && price && mrp > price ? mrp : null,
    currency: ld.currency || '',
    brand: cleanText(brand).slice(0, 80),
    sku: cleanText(sku).slice(0, 60),
    gtin: ld.gtin || '',
    image: image || '',
    rating,
    inStock,
    specs: specs.slice(0, 8)
  };
}

/**
 * Extracts top candidate product listings from a store's live search results page.
 * Honestly reports CAPTCHA/bot walls (`status: 'blocked'`) without trying to bypass them.
 * Self-contained for `chrome.scripting.executeScript({ func, args: [storeId, maxResults] })`.
 */
export function extractSearchResultsFromDocument(storeId, maxResults = 8, docArg) {
  const doc = docArg || document;
  const pageUrl = (doc.location && doc.location.href) || (typeof location !== 'undefined' ? location.href : '');
  const origin =
    (doc.location && doc.location.origin) ||
    (typeof location !== 'undefined' ? location.origin : '');

  const cleanText = (str) =>
    String(str || '')
      .replace(/\u200e|\u200f|\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const parseNum = (raw) => {
    if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
    if (!raw || typeof raw !== 'string') return null;
    const m = raw
      .replace(/\s+/g, ' ')
      .match(/(?:₹|Rs\.?|INR|\$|USD)?\s*([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/i);
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ''));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
  };

  const toAbsUrl = (href) => {
    if (!href) return '';
    const trimmed = href.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('//')) return `https:${trimmed}`;
    if (trimmed.startsWith('/') && origin) return `${origin}${trimmed}`;
    return trimmed;
  };

  // Step 1: Honest anti-bot / CAPTCHA detection
  const pageTitle = cleanText(doc.title || '').toLowerCase();
  const bodyText = cleanText((doc.body && doc.body.innerText) || (doc.body && doc.body.textContent) || '').slice(0, 2500);
  const bodyLower = bodyText.toLowerCase();

  const botSignals = [
    /robot or human\?/i,
    /enter the characters you see below/i,
    /type the characters you see in this image/i,
    /verify you are human/i,
    /verify you are a human/i,
    /access denied.*reference #/i,
    /pardon our interruption/i,
    /press & hold/i,
    /checking your browser before accessing/i,
    /just a moment\.\.\./i
  ];

  const hasCaptchaForm = Boolean(
    doc.querySelector('form[action*="validateCaptcha"], #captchacharacters, #px-captcha, .g-recaptcha')
  );

  if (
    hasCaptchaForm ||
    botSignals.some((rx) => rx.test(pageTitle) || rx.test(bodyLower))
  ) {
    return {
      status: 'blocked',
      reason: 'Store displayed a human verification / bot check page.',
      pageUrl,
      candidates: []
    };
  }

  const isIndiaStore = ['amazon_in', 'flipkart', 'tatacliq', 'croma', 'reliancedigital'].includes(storeId);
  const currencyRx = isIndiaStore
    ? /(?:₹|Rs\.?\s*)([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,2})?|[0-9]{2,7}(?:\.[0-9]{1,2})?)/i
    : /\$\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{2})?|[0-9]+(?:\.[0-9]{2})?)/;

  const candidates = [];
  const seenUrls = new Set();

  const pushCandidate = (item) => {
    if (!item || !item.title || item.title.length < 5) return;
    if (!item.price || !Number.isFinite(item.price) || item.price <= 0) return;
    const cleanUrl = (item.url || '').split('#')[0];
    const dedupeKey = cleanUrl || `${item.title.toLowerCase().slice(0, 60)}_${item.price}`;
    if (seenUrls.has(dedupeKey)) return;
    seenUrls.add(dedupeKey);

    candidates.push({
      title: cleanText(item.title).slice(0, 220),
      price: item.price,
      mrp: item.mrp && item.mrp > item.price ? item.mrp : null,
      url: cleanUrl || pageUrl,
      image: item.image || '',
      rating: item.rating || null,
      inStock: item.inStock !== false,
      sponsored: Boolean(item.sponsored)
    });
  };

  // Step 2: Store-specific card extractors
  if (storeId === 'amazon_in' || storeId === 'amazon_us') {
    const cards = doc.querySelectorAll('[data-component-type="s-search-result"][data-asin]');
    for (const card of cards) {
      if (candidates.length >= maxResults) break;
      const asin = card.getAttribute('data-asin');
      if (!asin) continue;
      const titleEl = card.querySelector('h2 a span, h2 span');
      const linkEl = card.querySelector('h2 a, a.a-link-normal[href*="/dp/"]');
      const priceEl = card.querySelector('.a-price:not(.a-text-price) .a-offscreen');
      const mrpEl = card.querySelector('.a-price.a-text-price .a-offscreen');
      const imgEl = card.querySelector('img.s-image');
      const ratingEl = card.querySelector('.a-icon-alt');
      const sponsored = /sponsored/i.test(cleanText(card.textContent).slice(0, 120));

      const price = parseNum(priceEl && priceEl.textContent);
      const mrp = parseNum(mrpEl && mrpEl.textContent);
      const rMatch = ratingEl && ratingEl.textContent.match(/([0-5](?:\.[0-9])?)/);
      const href = linkEl ? linkEl.getAttribute('href') : `/dp/${asin}`;

      pushCandidate({
        title: titleEl ? titleEl.textContent : '',
        price,
        mrp,
        url: toAbsUrl(href),
        image: imgEl ? imgEl.getAttribute('src') : '',
        rating: rMatch ? Number(rMatch[1]) : null,
        sponsored
      });
    }
  } else if (storeId === 'flipkart') {
    const cards = doc.querySelectorAll('div[data-id]');
    for (const card of cards) {
      if (candidates.length >= maxResults) break;
      const linkEl = card.querySelector('a[href*="/p/"]');
      if (!linkEl) continue;

      const titleEl =
        card.querySelector('div.KzDlHZ, div._4rR01T, a.wjcEIp, a.WKTcLC, a.IRpwTa, a.s1Q9rs') ||
        linkEl;
      let title = cleanText(titleEl.getAttribute('title') || titleEl.textContent);
      if (title.length < 6) {
        const imgAlt = card.querySelector('img[alt]');
        if (imgAlt) title = cleanText(imgAlt.getAttribute('alt'));
      }

      const priceEl = card.querySelector('div.Nx9bqj, div._30jeq3');
      let price = parseNum(priceEl && priceEl.textContent);
      if (!price) {
        const m = cleanText(card.textContent).match(currencyRx);
        if (m) price = parseNum(m[1]);
      }

      const mrpEl = card.querySelector('div.yRaY8j, div._3I9_wc');
      const mrp = parseNum(mrpEl && mrpEl.textContent);
      const imgEl = card.querySelector('img');
      const ratingEl = card.querySelector('div.XQDdHH, div._3LWZlK');
      const rMatch = ratingEl && ratingEl.textContent.match(/([0-5](?:\.[0-9])?)/);
      const cardText = cleanText(card.textContent);

      pushCandidate({
        title,
        price,
        mrp,
        url: toAbsUrl(linkEl.getAttribute('href')),
        image: imgEl ? imgEl.getAttribute('src') : '',
        rating: rMatch ? Number(rMatch[1]) : null,
        inStock: !/currently unavailable|out of stock|sold out/i.test(cardText)
      });
    }
  } else if (storeId === 'ebay') {
    const cards = doc.querySelectorAll('li.s-item');
    for (const card of cards) {
      if (candidates.length >= maxResults) break;
      const titleEl = card.querySelector('.s-item__title');
      const title = cleanText(titleEl && titleEl.textContent).replace(/^New Listing\s*/i, '');
      if (!title || /^shop on ebay$/i.test(title)) continue;
      const linkEl = card.querySelector('a.s-item__link');
      const priceEl = card.querySelector('.s-item__price');
      const imgEl = card.querySelector('img');
      pushCandidate({
        title,
        price: parseNum(priceEl && priceEl.textContent),
        url: linkEl ? toAbsUrl(linkEl.getAttribute('href')) : '',
        image: imgEl ? imgEl.getAttribute('src') : ''
      });
    }
  } else if (storeId === 'bestbuy') {
    const cards = doc.querySelectorAll('li.sku-item, [data-sku-id]');
    for (const card of cards) {
      if (candidates.length >= maxResults) break;
      const linkEl = card.querySelector('h4.sku-title a, .sku-header a, a[href*="/site/"]');
      const priceEl = card.querySelector('.priceView-customer-price span[aria-hidden="true"], [data-testid="customer-price"]');
      const imgEl = card.querySelector('img.product-image, img');
      let price = parseNum(priceEl && priceEl.textContent);
      if (!price) {
        const m = cleanText(card.textContent).match(currencyRx);
        if (m) price = parseNum(m[1]);
      }
      pushCandidate({
        title: linkEl ? linkEl.textContent : '',
        price,
        url: linkEl ? toAbsUrl(linkEl.getAttribute('href')) : '',
        image: imgEl ? imgEl.getAttribute('src') : ''
      });
    }
  } else if (storeId === 'walmart') {
    const cards = doc.querySelectorAll('[data-item-id], div[role="group"]');
    for (const card of cards) {
      if (candidates.length >= maxResults) break;
      const linkEl = card.querySelector('a[href*="/ip/"]');
      if (!linkEl) continue;
      const titleEl = card.querySelector('[data-automation-id="product-title"], span.lh-title') || linkEl;
      const priceEl = card.querySelector('[data-automation-id="product-price"], div[aria-hidden="true"]');
      let price = parseNum(priceEl && priceEl.textContent);
      if (!price) {
        const m = cleanText(card.textContent).match(currencyRx);
        if (m) price = parseNum(m[1]);
      }
      const imgEl = card.querySelector('img');
      pushCandidate({
        title: titleEl ? titleEl.textContent : '',
        price,
        url: toAbsUrl(linkEl.getAttribute('href')),
        image: imgEl ? imgEl.getAttribute('src') : ''
      });
    }
  }

  // Step 3: Universal semantic card fallback (handles Tata CLiQ, Croma, Reliance Digital, Target,
  // and protects against CSS class renames on Flipkart/Walmart/etc.)
  if (candidates.length === 0) {
    const urlPatternByStore = {
      amazon_in: /\/dp\/[A-Z0-9]{10}/i,
      amazon_us: /\/dp\/[A-Z0-9]{10}/i,
      flipkart: /\/p\/itm/i,
      tatacliq: /\/p-mp\d+/i,
      croma: /\/p\/\d+/i,
      reliancedigital: /\/p\/\d+/i,
      walmart: /\/ip\//i,
      bestbuy: /\/site\/.+\/\d+\.p/i,
      target: /\/p\//i,
      ebay: /\/itm\//i
    };
    const linkPattern = urlPatternByStore[storeId] || /\/(p|dp|ip|itm|product)\//i;

    const anchors = doc.querySelectorAll('a[href]');
    for (const a of anchors) {
      if (candidates.length >= maxResults) break;
      const href = a.getAttribute('href') || '';
      if (!linkPattern.test(href)) continue;

      // Walk up up to 4 ancestors to find the enclosing product card containing a currency price
      let container = a;
      let priceMatch = null;
      for (let depth = 0; depth < 5 && container; depth += 1) {
        const txt = cleanText(container.textContent);
        if (txt.length > 900) break;
        const m = txt.match(currencyRx);
        if (m) {
          priceMatch = m;
          break;
        }
        container = container.parentElement;
      }

      if (!container || !priceMatch) continue;
      const price = parseNum(priceMatch[1]);
      if (!price) continue;

      const headingEl =
        container.querySelector('h2, h3, h4, [class*="title" i], [class*="name" i], [data-test*="title" i]') ||
        a;
      let title = cleanText(
        a.getAttribute('title') ||
          headingEl.getAttribute('title') ||
          headingEl.textContent ||
          a.textContent
      );
      if (title.length < 6) {
        const img = container.querySelector('img[alt]');
        if (img) title = cleanText(img.getAttribute('alt'));
      }
      // Strip trailing price blob if anchor wrapped the entire card
      title = title.split(/(?:₹|Rs\.|\$)\s*[0-9]/i)[0].trim();

      const imgEl = container.querySelector('img');
      pushCandidate({
        title,
        price,
        url: toAbsUrl(href),
        image: imgEl ? imgEl.getAttribute('src') : '',
        inStock: !/out of stock|sold out|currently unavailable/i.test(cleanText(container.textContent))
      });
    }
  }

  return {
    status: candidates.length > 0 ? 'ok' : 'empty',
    reason: candidates.length > 0 ? '' : 'No matching product cards found in rendered DOM.',
    pageUrl,
    candidates
  };
}
