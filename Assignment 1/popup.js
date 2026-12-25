import {
  CURRENCIES,
  FALLBACK_RATES,
  STORAGE_KEY_PREFS,
  convertAmount,
  filterCurrencies,
  formatConvertedValue,
  formatRate,
  getCrossRate,
  getCurrencyMeta,
  loadRates,
  parseAmountInput,
  storageGet,
  storageSet
} from './rates.js';

const DEFAULT_PREFS = {
  from: 'USD',
  to: 'EUR',
  amount: '100'
};

const state = {
  from: DEFAULT_PREFS.from,
  to: DEFAULT_PREFS.to,
  lastEdited: 'from', // 'from' | 'to'
  rates: { ...FALLBACK_RATES },
  rateMeta: {
    updatedAt: null,
    fetchedAt: null,
    provider: 'Loading…',
    isFallback: false,
    fromCache: false,
    stale: false
  },
  pickerTarget: null, // 'from' | 'to' | null
  pickerResults: [],
  highlightedIndex: 0,
  swapFlipped: false
};

const els = {
  statusLabel: document.getElementById('status-label'),
  refreshBtn: document.getElementById('refresh-btn'),
  fromCurrencyBtn: document.getElementById('from-currency-btn'),
  toCurrencyBtn: document.getElementById('to-currency-btn'),
  fromFlag: document.getElementById('from-flag'),
  fromCode: document.getElementById('from-code'),
  fromName: document.getElementById('from-name'),
  fromSymbol: document.getElementById('from-symbol'),
  fromAmount: document.getElementById('from-amount'),
  toFlag: document.getElementById('to-flag'),
  toCode: document.getElementById('to-code'),
  toName: document.getElementById('to-name'),
  toSymbol: document.getElementById('to-symbol'),
  toAmount: document.getElementById('to-amount'),
  swapBtn: document.getElementById('swap-btn'),
  copyBtn: document.getElementById('copy-btn'),
  copyLabel: document.getElementById('copy-label'),
  quickChips: Array.from(document.querySelectorAll('.chip[data-amount]')),
  ratePrimary: document.getElementById('rate-primary'),
  rateInverse: document.getElementById('rate-inverse'),
  sourceInfo: document.getElementById('source-info'),
  pickerOverlay: document.getElementById('picker-overlay'),
  pickerTitle: document.getElementById('picker-title'),
  pickerCloseBtn: document.getElementById('picker-close-btn'),
  pickerSearch: document.getElementById('picker-search'),
  pickerClearBtn: document.getElementById('picker-clear-btn'),
  pickerList: document.getElementById('picker-list')
};

let copyResetTimer = null;

function getAvailableCodes() {
  const known = new Set(CURRENCIES.map((c) => c.code));
  const rateKeys = Object.keys(state.rates || {});
  const extras = rateKeys.filter((k) => !known.has(k) && /^[A-Z]{3}$/.test(k));
  return [...Array.from(known).filter((k) => state.rates[k] > 0), ...extras];
}

function savePrefs() {
  storageSet(STORAGE_KEY_PREFS, {
    from: state.from,
    to: state.to,
    amount: els.fromAmount.value
  });
}

function updateCurrencyHeaders() {
  const fromMeta = getCurrencyMeta(state.from);
  const toMeta = getCurrencyMeta(state.to);

  els.fromFlag.textContent = fromMeta.flag;
  els.fromCode.textContent = fromMeta.code;
  els.fromName.textContent = fromMeta.name;
  els.fromSymbol.textContent = fromMeta.symbol;

  els.toFlag.textContent = toMeta.flag;
  els.toCode.textContent = toMeta.code;
  els.toName.textContent = toMeta.name;
  els.toSymbol.textContent = toMeta.symbol;
}

function updateRateBanner() {
  const forward = getCrossRate(state.rates, state.from, state.to);
  const inverse = getCrossRate(state.rates, state.to, state.from);

  els.ratePrimary.textContent = `1 ${state.from} = ${formatRate(forward)} ${state.to}`;
  els.rateInverse.textContent = `1 ${state.to} = ${formatRate(inverse)} ${state.from}`;
}

function syncActiveChip() {
  const current = parseAmountInput(els.fromAmount.value);
  for (const chip of els.quickChips) {
    const val = Number(chip.dataset.amount);
    chip.classList.toggle('is-active', current !== null && current === val);
  }
}

function recalculate(direction = state.lastEdited) {
  updateCurrencyHeaders();
  updateRateBanner();

  if (direction === 'to') {
    const targetVal = parseAmountInput(els.toAmount.value);
    if (targetVal === null) {
      els.fromAmount.value = '';
    } else {
      const converted = convertAmount(targetVal, state.rates, state.to, state.from);
      els.fromAmount.value = converted === null ? '' : formatConvertedValue(converted, state.from);
    }
  } else {
    const sourceVal = parseAmountInput(els.fromAmount.value);
    if (sourceVal === null) {
      els.toAmount.value = '';
    } else {
      const converted = convertAmount(sourceVal, state.rates, state.from, state.to);
      els.toAmount.value = converted === null ? '' : formatConvertedValue(converted, state.to);
    }
  }

  syncActiveChip();
}

function formatRelativeTime(timestampMs) {
  if (!timestampMs) return '';
  const diffMin = Math.max(0, Math.round((Date.now() - timestampMs) / 60000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const date = new Date(timestampMs);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function updateStatusDisplay() {
  const { isFallback, stale, fromCache, fetchedAt, updatedAt, provider } = state.rateMeta;
  els.statusLabel.classList.remove('is-live', 'is-offline');

  if (isFallback) {
    els.statusLabel.textContent = 'Offline rates';
    els.statusLabel.classList.add('is-offline');
    els.sourceInfo.textContent = 'Using built-in reference rates · Connect to update';
    return;
  }

  if (stale) {
    els.statusLabel.textContent = 'Cached · Offline';
    els.statusLabel.classList.add('is-offline');
  } else if (fromCache) {
    els.statusLabel.textContent = 'Live · Cached';
    els.statusLabel.classList.add('is-live');
  } else {
    els.statusLabel.textContent = 'Live rates';
    els.statusLabel.classList.add('is-live');
  }

  const when = formatRelativeTime(fetchedAt || updatedAt);
  els.sourceInfo.textContent = when
    ? `${provider} · Synced ${when}`
    : `Rates via ${provider}`;
}

async function refreshRates(forceRefresh = false) {
  els.refreshBtn.classList.add('is-spinning');
  els.refreshBtn.disabled = true;
  if (forceRefresh) {
    els.statusLabel.textContent = 'Updating…';
    els.statusLabel.classList.remove('is-live', 'is-offline');
  }

  try {
    const result = await loadRates({ forceRefresh });
    state.rates = result.rates;
    state.rateMeta = {
      updatedAt: result.updatedAt,
      fetchedAt: result.fetchedAt,
      provider: result.provider,
      isFallback: Boolean(result.isFallback),
      fromCache: Boolean(result.fromCache),
      stale: Boolean(result.stale)
    };

    // Ensure selected currencies still exist in the loaded table
    if (!state.rates[state.from]) state.from = 'USD';
    if (!state.rates[state.to]) state.to = 'EUR';

    updateStatusDisplay();
    recalculate(state.lastEdited);
  } finally {
    els.refreshBtn.classList.remove('is-spinning');
    els.refreshBtn.disabled = false;
  }
}

function sanitizeInputValue(raw) {
  // Keep digits, at most one decimal point, and commas
  let cleaned = raw.replace(/[^\d.,]/g, '');
  const firstDot = cleaned.indexOf('.');
  if (firstDot !== -1) {
    cleaned =
      cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, '');
  }
  return cleaned;
}

function swapCurrencies() {
  const prevFrom = state.from;
  state.from = state.to;
  state.to = prevFrom;
  state.lastEdited = 'from';

  state.swapFlipped = !state.swapFlipped;
  els.swapBtn.classList.toggle('is-rotated', state.swapFlipped);

  recalculate('from');
  savePrefs();
}

async function copyConvertedValue() {
  const val = els.toAmount.value.trim();
  if (!val) return;
  const textToCopy = `${val} ${state.to}`;

  try {
    await navigator.clipboard.writeText(textToCopy);
  } catch {
    // Fallback copy via temporary input
    const temp = document.createElement('input');
    temp.value = textToCopy;
    document.body.appendChild(temp);
    temp.select();
    document.execCommand('copy');
    document.body.removeChild(temp);
  }

  els.copyBtn.classList.add('is-copied');
  els.copyLabel.textContent = 'Copied';
  clearTimeout(copyResetTimer);
  copyResetTimer = setTimeout(() => {
    els.copyBtn.classList.remove('is-copied');
    els.copyLabel.textContent = 'Copy';
  }, 1400);
}

/* --- Searchable Currency Picker --- */

function openPicker(target) {
  state.pickerTarget = target;
  state.highlightedIndex = 0;

  els.pickerTitle.textContent =
    target === 'from' ? 'Convert from' : 'Convert to';
  els.pickerSearch.value = '';
  els.pickerClearBtn.hidden = true;
  els.pickerOverlay.hidden = false;

  els.fromCurrencyBtn.setAttribute('aria-expanded', String(target === 'from'));
  els.toCurrencyBtn.setAttribute('aria-expanded', String(target === 'to'));

  renderPickerList('');
  requestAnimationFrame(() => els.pickerSearch.focus());
}

function closePicker() {
  const target = state.pickerTarget;
  state.pickerTarget = null;
  els.pickerOverlay.hidden = true;
  els.fromCurrencyBtn.setAttribute('aria-expanded', 'false');
  els.toCurrencyBtn.setAttribute('aria-expanded', 'false');

  if (target === 'from') {
    els.fromCurrencyBtn.focus();
  } else if (target === 'to') {
    els.toCurrencyBtn.focus();
  }
}

function selectCurrency(code) {
  if (!state.pickerTarget) return;
  if (state.pickerTarget === 'from') {
    if (code === state.to) {
      state.to = state.from;
    }
    state.from = code;
  } else {
    if (code === state.from) {
      state.from = state.to;
    }
    state.to = code;
  }

  closePicker();
  recalculate('from');
  savePrefs();
}

function createPickerButton(item, index, selectedCode) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'picker-item';
  btn.setAttribute('role', 'option');
  btn.dataset.code = item.code;
  btn.dataset.index = String(index);

  const isSelected = item.code === selectedCode;
  if (isSelected) btn.classList.add('is-selected');
  if (index === state.highlightedIndex) btn.classList.add('is-highlighted');
  btn.setAttribute('aria-selected', String(isSelected));

  const flag = document.createElement('span');
  flag.className = 'flag';
  flag.setAttribute('aria-hidden', 'true');
  flag.textContent = item.flag;

  const info = document.createElement('span');
  info.className = 'picker-item-info';

  const top = document.createElement('span');
  top.className = 'picker-item-top';

  const codeSpan = document.createElement('span');
  codeSpan.className = 'picker-item-code';
  codeSpan.textContent = item.code;

  const symSpan = document.createElement('span');
  symSpan.className = 'picker-item-symbol';
  symSpan.textContent = item.symbol !== item.code ? item.symbol : '';

  top.append(codeSpan, symSpan);

  const nameSpan = document.createElement('span');
  nameSpan.className = 'picker-item-name';
  nameSpan.textContent = item.name;

  info.append(top, nameSpan);
  btn.append(flag, info);

  if (isSelected) {
    const check = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    check.setAttribute('class', 'picker-check');
    check.setAttribute('width', '16');
    check.setAttribute('height', '16');
    check.setAttribute('viewBox', '0 0 16 16');
    check.setAttribute('fill', 'none');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M3.5 8.5L6.5 11.5L12.5 4.75');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    check.appendChild(path);
    btn.appendChild(check);
  }

  btn.addEventListener('click', () => selectCurrency(item.code));
  btn.addEventListener('mouseenter', () => setHighlightedIndex(index, false));
  return btn;
}

function setHighlightedIndex(nextIndex, scrollIntoView = true) {
  if (state.pickerResults.length === 0) return;
  const clamped = Math.max(0, Math.min(nextIndex, state.pickerResults.length - 1));
  state.highlightedIndex = clamped;

  const buttons = els.pickerList.querySelectorAll('.picker-item');
  buttons.forEach((btn, idx) => {
    const active = idx === clamped;
    btn.classList.toggle('is-highlighted', active);
    if (active && scrollIntoView) {
      btn.scrollIntoView({ block: 'nearest' });
    }
  });
}

function renderPickerList(query) {
  const { popular, others } = filterCurrencies(getAvailableCodes(), query);
  const selectedCode = state.pickerTarget === 'from' ? state.from : state.to;
  state.pickerResults = [...popular, ...others];
  state.highlightedIndex = 0;

  els.pickerList.innerHTML = '';

  if (state.pickerResults.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'picker-empty';
    empty.textContent = `No currencies matching "${query.trim()}"`;
    els.pickerList.appendChild(empty);
    return;
  }

  let runningIndex = 0;

  if (popular.length > 0) {
    const popHeader = document.createElement('div');
    popHeader.className = 'picker-section-label';
    popHeader.textContent = 'Popular';
    els.pickerList.appendChild(popHeader);

    for (const item of popular) {
      els.pickerList.appendChild(createPickerButton(item, runningIndex++, selectedCode));
    }
  }

  if (others.length > 0) {
    if (popular.length > 0) {
      const allHeader = document.createElement('div');
      allHeader.className = 'picker-section-label';
      allHeader.textContent = 'All currencies';
      els.pickerList.appendChild(allHeader);
    }
    for (const item of others) {
      els.pickerList.appendChild(createPickerButton(item, runningIndex++, selectedCode));
    }
  }
}

/* --- Event Wiring --- */

function bindEvents() {
  els.fromAmount.addEventListener('input', (e) => {
    const cleaned = sanitizeInputValue(e.target.value);
    if (cleaned !== e.target.value) {
      e.target.value = cleaned;
    }
    state.lastEdited = 'from';
    recalculate('from');
    savePrefs();
  });

  els.toAmount.addEventListener('input', (e) => {
    const cleaned = sanitizeInputValue(e.target.value);
    if (cleaned !== e.target.value) {
      e.target.value = cleaned;
    }
    state.lastEdited = 'to';
    recalculate('to');
    savePrefs();
  });

  els.fromAmount.addEventListener('focus', () => els.fromAmount.select());
  els.toAmount.addEventListener('focus', () => els.toAmount.select());

  els.fromCurrencyBtn.addEventListener('click', () => openPicker('from'));
  els.toCurrencyBtn.addEventListener('click', () => openPicker('to'));
  els.swapBtn.addEventListener('click', swapCurrencies);
  els.copyBtn.addEventListener('click', copyConvertedValue);
  els.refreshBtn.addEventListener('click', () => refreshRates(true));

  for (const chip of els.quickChips) {
    chip.addEventListener('click', () => {
      els.fromAmount.value = chip.dataset.amount;
      state.lastEdited = 'from';
      recalculate('from');
      savePrefs();
    });
  }

  els.pickerCloseBtn.addEventListener('click', closePicker);

  els.pickerSearch.addEventListener('input', () => {
    const q = els.pickerSearch.value;
    els.pickerClearBtn.hidden = q.length === 0;
    renderPickerList(q);
  });

  els.pickerClearBtn.addEventListener('click', () => {
    els.pickerSearch.value = '';
    els.pickerClearBtn.hidden = true;
    renderPickerList('');
    els.pickerSearch.focus();
  });

  document.addEventListener('keydown', (e) => {
    if (state.pickerTarget) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closePicker();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightedIndex(state.highlightedIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightedIndex(state.highlightedIndex - 1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = state.pickerResults[state.highlightedIndex];
        if (chosen) selectCurrency(chosen.code);
      }
      return;
    }

    if (e.altKey && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      swapCurrencies();
    }
  });
}

async function init() {
  bindEvents();

  const savedPrefs = await storageGet(STORAGE_KEY_PREFS);
  if (savedPrefs && typeof savedPrefs === 'object') {
    if (savedPrefs.from) state.from = savedPrefs.from;
    if (savedPrefs.to) state.to = savedPrefs.to;
    els.fromAmount.value =
      typeof savedPrefs.amount === 'string' ? savedPrefs.amount : DEFAULT_PREFS.amount;
  } else {
    els.fromAmount.value = DEFAULT_PREFS.amount;
  }

  // Immediate first render with bundled rates so popup opens with zero flash
  recalculate('from');
  els.fromAmount.focus();
  els.fromAmount.select();

  // Load cached or fresh live rates
  await refreshRates(false);
}

init();
