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
import {
  DEFAULT_AI_SETTINGS,
  MODELS,
  STORAGE_KEY_AI_SETTINGS,
  getApiKeyForModel,
  getModelConfig
} from './models.js';
import { runStructuredCurrencyQuery } from './llm.js';

const DEFAULT_PREFS = {
  from: 'USD',
  to: 'EUR',
  amount: '100'
};

const state = {
  from: DEFAULT_PREFS.from,
  to: DEFAULT_PREFS.to,
  lastEdited: 'from', // 'from' | 'to'
  activeMode: 'converter', // 'converter' | 'ai'
  settingsOpen: false,
  aiSettings: { ...DEFAULT_AI_SETTINGS },
  aiAbortController: null,
  lastAiData: null,
  rawJsonVisible: true,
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
  settingsBtn: document.getElementById('settings-btn'),
  tabConverter: document.getElementById('tab-converter'),
  tabAi: document.getElementById('tab-ai'),
  converterPanel: document.getElementById('converter-panel'),
  aiPanel: document.getElementById('ai-panel'),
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
  pickerList: document.getElementById('picker-list'),
  aiModelPill: document.getElementById('ai-model-pill'),
  aiKeyDot: document.getElementById('ai-key-dot'),
  aiModelLabel: document.getElementById('ai-model-label'),
  aiKeyCta: document.getElementById('ai-key-cta'),
  aiPrompt: document.getElementById('ai-prompt'),
  aiExampleChips: Array.from(document.querySelectorAll('.ai-example-chip[data-prompt]')),
  aiSimulateRetry: document.getElementById('ai-simulate-retry'),
  aiSubmitBtn: document.getElementById('ai-submit-btn'),
  aiStatusBar: document.getElementById('ai-status-bar'),
  aiStatusBadge: document.getElementById('ai-status-badge'),
  aiMetrics: document.getElementById('ai-metrics'),
  aiRetryNote: document.getElementById('ai-retry-note'),
  aiStreamBox: document.getElementById('ai-stream-box'),
  aiStreamLabel: document.getElementById('ai-stream-label'),
  aiToggleRaw: document.getElementById('ai-toggle-raw'),
  aiStreamText: document.getElementById('ai-stream-text'),
  aiResultCard: document.getElementById('ai-result-card'),
  aiResultIntent: document.getElementById('ai-result-intent'),
  aiResultTotal: document.getElementById('ai-result-total'),
  aiApplyBtn: document.getElementById('ai-apply-btn'),
  aiResultSummary: document.getElementById('ai-result-summary'),
  aiResultItems: document.getElementById('ai-result-items'),
  aiResultAssumptions: document.getElementById('ai-result-assumptions'),
  aiErrorBox: document.getElementById('ai-error-box'),
  settingsOverlay: document.getElementById('settings-overlay'),
  settingsCloseBtn: document.getElementById('settings-close-btn'),
  settingsForm: document.getElementById('settings-form'),
  settingsModel: document.getElementById('settings-model'),
  settingsGeminiKey: document.getElementById('settings-gemini-key'),
  settingsAnthropicKey: document.getElementById('settings-anthropic-key'),
  settingsClearBtn: document.getElementById('settings-clear-btn'),
  settingsFeedback: document.getElementById('settings-feedback'),
  secretToggles: Array.from(document.querySelectorAll('.secret-toggle[data-target]'))
};

let copyResetTimer = null;
let settingsFeedbackTimer = null;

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

/* --- Mode Tabs & AI Settings --- */

function setMode(mode) {
  const next = mode === 'ai' ? 'ai' : 'converter';
  state.activeMode = next;

  const isAi = next === 'ai';
  els.tabConverter.classList.toggle('is-active', !isAi);
  els.tabConverter.setAttribute('aria-selected', String(!isAi));
  els.tabAi.classList.toggle('is-active', isAi);
  els.tabAi.setAttribute('aria-selected', String(isAi));

  els.converterPanel.hidden = isAi;
  els.aiPanel.hidden = !isAi;

  if (isAi) {
    requestAnimationFrame(() => els.aiPrompt.focus());
  } else {
    requestAnimationFrame(() => els.fromAmount.focus());
  }
}

function populateModelSelect() {
  els.settingsModel.innerHTML = '';
  for (const model of MODELS) {
    const option = document.createElement('option');
    option.value = model.id;
    option.textContent = `${model.label} (${model.providerLabel})`;
    els.settingsModel.appendChild(option);
  }
}

function updateAiBar() {
  const model = getModelConfig(state.aiSettings.modelId);
  const hasKey = Boolean(getApiKeyForModel(state.aiSettings, model.id));

  els.aiModelLabel.textContent = model.label;
  els.aiKeyDot.classList.toggle('is-ready', hasKey);
  els.aiKeyCta.hidden = hasKey;
}

function openSettings() {
  if (state.pickerTarget) closePicker();
  state.settingsOpen = true;

  els.settingsModel.value = getModelConfig(state.aiSettings.modelId).id;
  els.settingsGeminiKey.value = state.aiSettings.geminiApiKey || '';
  els.settingsAnthropicKey.value = state.aiSettings.anthropicApiKey || '';
  els.settingsFeedback.textContent = '';
  els.settingsOverlay.hidden = false;

  requestAnimationFrame(() => els.settingsModel.focus());
}

function closeSettings() {
  state.settingsOpen = false;
  els.settingsOverlay.hidden = true;
  els.settingsBtn.focus();
}

function showSettingsFeedback(message) {
  els.settingsFeedback.textContent = message;
  clearTimeout(settingsFeedbackTimer);
  settingsFeedbackTimer = setTimeout(() => {
    els.settingsFeedback.textContent = '';
  }, 2200);
}

async function saveAiSettings(e) {
  e.preventDefault();
  state.aiSettings = {
    modelId: els.settingsModel.value,
    geminiApiKey: els.settingsGeminiKey.value.trim(),
    anthropicApiKey: els.settingsAnthropicKey.value.trim()
  };
  await storageSet(STORAGE_KEY_AI_SETTINGS, state.aiSettings);
  updateAiBar();
  showSettingsFeedback('Saved locally to chrome.storage.local');
}

async function clearApiKeys() {
  els.settingsGeminiKey.value = '';
  els.settingsAnthropicKey.value = '';
  state.aiSettings = {
    ...state.aiSettings,
    geminiApiKey: '',
    anthropicApiKey: ''
  };
  await storageSet(STORAGE_KEY_AI_SETTINGS, state.aiSettings);
  updateAiBar();
  showSettingsFeedback('API keys cleared');
}

function formatCurrencyDisplay(amount, currencyCode) {
  if (!Number.isFinite(amount) || !currencyCode) return '—';
  const meta = getCurrencyMeta(currencyCode);
  const formatted = formatConvertedValue(amount, currencyCode);
  const num = Number(formatted);
  const localized = Number.isFinite(num)
    ? num.toLocaleString('en-US', {
        minimumFractionDigits: meta.decimals,
        maximumFractionDigits: Math.max(meta.decimals, 4)
      })
    : formatted;
  const sym = meta.symbol && meta.symbol !== meta.code ? `${meta.symbol}` : '';
  return `${meta.flag} ${sym}${localized} ${meta.code}`.trim();
}

function formatMetricsSummary(result) {
  const parts = [];
  if (Number.isFinite(result.ttftMs)) {
    parts.push(`TTFT ${result.ttftMs}ms`);
  }
  if (Number.isFinite(result.latencyMs)) {
    const sec = (result.latencyMs / 1000).toFixed(2);
    parts.push(`${sec}s`);
  }
  if (Number.isFinite(result.costUsd) && result.costUsd > 0) {
    parts.push(`$${result.costUsd < 0.0001 ? result.costUsd.toFixed(6) : result.costUsd.toFixed(4)}`);
  }
  return parts.join(' · ');
}

function setRawJsonVisible(visible) {
  state.rawJsonVisible = visible;
  els.aiStreamText.hidden = !visible;
  els.aiToggleRaw.textContent = visible ? 'Hide JSON' : 'Show JSON';
}

function renderAiResult(data) {
  state.lastAiData = data;
  els.aiResultIntent.textContent = String(data.intent || 'result').toUpperCase();

  if (data.intent === 'unsupported' || data.total_in_target === null || !data.target_currency) {
    els.aiResultTotal.textContent = 'Unsupported query';
    els.aiApplyBtn.hidden = true;
  } else {
    els.aiResultTotal.textContent = formatCurrencyDisplay(data.total_in_target, data.target_currency);
    const canApply =
      Array.isArray(data.items) &&
      data.items.length > 0 &&
      Boolean(state.rates[data.items[0].original_currency]) &&
      Boolean(state.rates[data.target_currency]);
    els.aiApplyBtn.hidden = !canApply;
  }

  els.aiResultSummary.textContent = data.summary || '';

  els.aiResultItems.innerHTML = '';
  if (Array.isArray(data.items) && data.items.length > 0) {
    els.aiResultItems.hidden = false;
    for (const item of data.items) {
      const row = document.createElement('div');
      row.className = 'ai-result-item';

      const label = document.createElement('span');
      label.className = 'ai-result-item-label';
      label.textContent = item.label;
      label.title = item.label;

      const val = document.createElement('span');
      val.className = 'ai-result-item-val';
      const origStr = `${formatConvertedValue(item.original_amount, item.original_currency)} ${item.original_currency}`;
      const convStr = data.target_currency
        ? `${formatConvertedValue(item.converted_amount, data.target_currency)} ${data.target_currency}`
        : String(item.converted_amount);
      val.textContent = `${origStr} → ${convStr}`;

      row.append(label, val);
      els.aiResultItems.appendChild(row);
    }
  } else {
    els.aiResultItems.hidden = true;
  }

  els.aiResultAssumptions.innerHTML = '';
  if (Array.isArray(data.assumptions) && data.assumptions.length > 0) {
    els.aiResultAssumptions.hidden = false;
    for (const note of data.assumptions) {
      const li = document.createElement('li');
      li.textContent = note;
      els.aiResultAssumptions.appendChild(li);
    }
  } else {
    els.aiResultAssumptions.hidden = true;
  }

  els.aiResultCard.hidden = false;
}

function applyAiResultToConverter() {
  const data = state.lastAiData;
  if (!data || !data.target_currency || !Array.isArray(data.items) || data.items.length === 0) {
    return;
  }
  const first = data.items[0];
  if (!state.rates[first.original_currency] || !state.rates[data.target_currency]) {
    return;
  }

  state.from = first.original_currency;
  state.to = data.target_currency;
  state.lastEdited = 'from';
  els.fromAmount.value = String(first.original_amount);
  recalculate('from');
  savePrefs();
  setMode('converter');
}

function setAiBusy(busy) {
  if (busy) {
    els.aiSubmitBtn.textContent = 'Stop';
    els.aiSubmitBtn.classList.add('is-stop');
  } else {
    els.aiSubmitBtn.textContent = 'Ask AI';
    els.aiSubmitBtn.classList.remove('is-stop');
  }
}

async function handleAiSubmit() {
  // If already streaming, clicking acts as Stop/Cancel
  if (state.aiAbortController) {
    state.aiAbortController.abort();
    return;
  }

  const prompt = els.aiPrompt.value.trim();
  els.aiErrorBox.hidden = true;
  els.aiRetryNote.hidden = true;
  els.aiResultCard.hidden = true;
  els.aiStreamBox.hidden = true;
  els.aiToggleRaw.hidden = true;
  state.lastAiData = null;

  if (!prompt) {
    els.aiStatusBar.hidden = true;
    els.aiErrorBox.textContent = 'Enter a currency question first, or pick one of the examples above.';
    els.aiErrorBox.hidden = false;
    els.aiPrompt.focus();
    return;
  }

  const model = getModelConfig(state.aiSettings.modelId);
  const apiKey = getApiKeyForModel(state.aiSettings, model.id);
  if (!apiKey) {
    els.aiStatusBar.hidden = true;
    els.aiErrorBox.textContent = `No API key saved for ${model.label}. Click "Add API key" or open Settings to add one.`;
    els.aiErrorBox.hidden = false;
    return;
  }

  const controller = new AbortController();
  state.aiAbortController = controller;
  setAiBusy(true);

  els.aiStatusBar.hidden = false;
  els.aiStatusBadge.className = 'ai-status-badge';
  els.aiStatusBadge.textContent = 'Connecting…';
  els.aiMetrics.textContent = `${model.label} · 0.0s`;

  els.aiStreamBox.hidden = false;
  els.aiStreamLabel.textContent = 'Live Stream · Attempt 1';
  els.aiStreamText.classList.add('is-streaming');
  els.aiStreamText.textContent = 'Waiting for first token…';
  setRawJsonVisible(true);
  els.aiStreamBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  const simulateFirstFailure = Boolean(els.aiSimulateRetry?.checked);
  const startedAt = performance.now();
  let chunkCount = 0;
  let currentAttempt = 1;
  const elapsedTimer = setInterval(() => {
    const sec = ((performance.now() - startedAt) / 1000).toFixed(1);
    els.aiMetrics.textContent =
      chunkCount > 0 ? `${model.label} · ${sec}s · ${chunkCount} chunks` : `${model.label} · ${sec}s`;
  }, 150);

  try {
    const result = await runStructuredCurrencyQuery({
      prompt,
      modelId: model.id,
      apiKey,
      rates: state.rates,
      defaultTargetCurrency: state.to || 'USD',
      signal: controller.signal,
      simulateFirstFailure,
      onStatus: ({ phase, attempt, error }) => {
        currentAttempt = attempt || currentAttempt;
        if (phase === 'streaming') {
          els.aiStatusBadge.className = 'ai-status-badge';
          els.aiStatusBadge.textContent = attempt === 1 ? 'Connecting…' : 'Retrying (2/2)…';
          els.aiStreamLabel.textContent = `Live Stream · Attempt ${attempt}`;
        } else if (phase === 'thinking') {
          els.aiStatusBadge.className = 'ai-status-badge';
          els.aiStatusBadge.textContent = 'Model thinking…';
          if (chunkCount === 0) {
            els.aiStreamText.textContent = 'Model is reasoning before emitting JSON…';
          }
        } else if (phase === 'validating') {
          els.aiStatusBadge.className = 'ai-status-badge';
          els.aiStatusBadge.textContent = 'Validating JSON…';
        } else if (phase === 'retrying') {
          chunkCount = 0;
          els.aiStatusBadge.className = 'ai-status-badge is-retry';
          els.aiStatusBadge.textContent = 'Retrying once…';
          els.aiRetryNote.textContent = `Attempt 1 failed validation — retrying with error: ${error}`;
          els.aiRetryNote.hidden = false;
          els.aiStreamLabel.textContent = 'Live Stream · Attempt 2 (Retry)';
          els.aiStreamText.textContent = 'Waiting for retry response…';
        }
      },
      onChunk: (_delta, fullText) => {
        chunkCount += 1;
        els.aiStatusBadge.textContent =
          currentAttempt === 1 ? 'Streaming…' : 'Streaming retry…';
        els.aiStreamLabel.textContent = `Live Stream · Attempt ${currentAttempt} · ${chunkCount} ${chunkCount === 1 ? 'chunk' : 'chunks'}`;
        els.aiStreamText.textContent = fullText;
        els.aiStreamText.scrollTop = els.aiStreamText.scrollHeight;
      }
    });

    clearInterval(elapsedTimer);
    els.aiStreamText.classList.remove('is-streaming');
    els.aiMetrics.textContent = formatMetricsSummary(result);
    els.aiToggleRaw.hidden = false;

    if (result.ok) {
      els.aiStatusBadge.className =
        result.attempts === 1 ? 'ai-status-badge is-valid' : 'ai-status-badge is-retry';
      els.aiStatusBadge.textContent =
        result.attempts === 1 ? 'Valid JSON · 1st try' : 'Valid JSON · Retried once';

      // Keep validated JSON visible so streamed output stays inspectable (user can click Hide JSON)
      els.aiStreamLabel.textContent = `Validated JSON · ${chunkCount} ${chunkCount === 1 ? 'chunk' : 'chunks'}`;
      els.aiStreamText.textContent = JSON.stringify(result.data, null, 2);
      setRawJsonVisible(true);
      renderAiResult(result.data);
      els.aiResultCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else {
      els.aiStatusBadge.className = 'ai-status-badge is-retry';
      els.aiStatusBadge.textContent = 'Validation failed (2/2)';
      els.aiStreamLabel.textContent = 'Last Raw Output';
      els.aiErrorBox.textContent = `Model failed schema validation after 1 retry. ${result.error}`;
      els.aiErrorBox.hidden = false;
    }
  } catch (err) {
    clearInterval(elapsedTimer);
    els.aiStreamText.classList.remove('is-streaming');
    if (err?.name === 'AbortError') {
      els.aiStatusBadge.className = 'ai-status-badge';
      els.aiStatusBadge.textContent = 'Cancelled';
      if (chunkCount === 0) {
        els.aiStreamBox.hidden = true;
      }
    } else {
      els.aiStatusBadge.className = 'ai-status-badge is-retry';
      els.aiStatusBadge.textContent = 'Request failed';
      if (chunkCount === 0) {
        els.aiStreamBox.hidden = true;
      }
      els.aiErrorBox.textContent = err?.message || 'Unexpected error calling LLM API.';
      els.aiErrorBox.hidden = false;
    }
  } finally {
    clearInterval(elapsedTimer);
    state.aiAbortController = null;
    setAiBusy(false);
  }
}

/* --- Event Wiring --- */

function bindEvents() {
  els.tabConverter.addEventListener('click', () => setMode('converter'));
  els.tabAi.addEventListener('click', () => setMode('ai'));
  els.settingsBtn.addEventListener('click', openSettings);
  els.settingsCloseBtn.addEventListener('click', closeSettings);
  els.settingsForm.addEventListener('submit', saveAiSettings);
  els.settingsClearBtn.addEventListener('click', clearApiKeys);
  els.aiModelPill.addEventListener('click', openSettings);
  els.aiKeyCta.addEventListener('click', openSettings);
  els.aiToggleRaw.addEventListener('click', () => setRawJsonVisible(!state.rawJsonVisible));
  els.aiApplyBtn.addEventListener('click', applyAiResultToConverter);

  for (const btn of els.secretToggles) {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.target);
      if (!input) return;
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      btn.textContent = showing ? 'Show' : 'Hide';
    });
  }

  for (const chip of els.aiExampleChips) {
    chip.addEventListener('click', () => {
      els.aiPrompt.value = chip.dataset.prompt;
      els.aiPrompt.focus();
    });
  }

  els.aiSubmitBtn.addEventListener('click', handleAiSubmit);
  els.aiPrompt.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      handleAiSubmit();
    }
  });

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
    if (state.settingsOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeSettings();
      }
      return;
    }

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

    if (state.activeMode === 'converter' && e.altKey && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      swapCurrencies();
    }
  });
}

async function init() {
  populateModelSelect();
  bindEvents();

  const [savedPrefs, savedAi] = await Promise.all([
    storageGet(STORAGE_KEY_PREFS),
    storageGet(STORAGE_KEY_AI_SETTINGS)
  ]);

  if (savedPrefs && typeof savedPrefs === 'object') {
    if (savedPrefs.from) state.from = savedPrefs.from;
    if (savedPrefs.to) state.to = savedPrefs.to;
    els.fromAmount.value =
      typeof savedPrefs.amount === 'string' ? savedPrefs.amount : DEFAULT_PREFS.amount;
  } else {
    els.fromAmount.value = DEFAULT_PREFS.amount;
  }

  if (savedAi && typeof savedAi === 'object') {
    state.aiSettings = {
      modelId: getModelConfig(savedAi.modelId).id,
      geminiApiKey: typeof savedAi.geminiApiKey === 'string' ? savedAi.geminiApiKey : '',
      anthropicApiKey: typeof savedAi.anthropicApiKey === 'string' ? savedAi.anthropicApiKey : ''
    };
  }
  updateAiBar();

  // Immediate first render with bundled rates so popup opens with zero flash
  recalculate('from');
  els.fromAmount.focus();
  els.fromAmount.select();

  // Load cached or fresh live rates
  await refreshRates(false);
}

init();
