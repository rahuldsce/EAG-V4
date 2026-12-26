/**
 * PriceScout Agent — Step 4B: Toolbar Popup UI Controller.
 *
 * Connects the popup to `background.js`:
 *  - Auto-detects country (IN / US) and product from the active tab
 *  - Lets user switch country manually (IN ↔ US) and pick which stores to compare
 *  - Starts/stops the background multi-turn agent and displays live Reasoning Chain + Deals
 */

import {
  DEFAULT_SETTINGS,
  MODELS,
  STORAGE_KEY_SETTINGS,
  STORAGE_KEY_STORE_PREFS
} from './models.js';
import {
  DEFAULT_COUNTRY,
  getCountryConfig,
  getDefaultSelectedStoreIds,
  getStoresForCountry
} from './stores.js';
import { formatPrice } from './priceUtils.js';

// ── DOM References ───────────────────────────────────────────────────────────

const el = {
  countryInBtn: document.getElementById('countryInBtn'),
  countryUsBtn: document.getElementById('countryUsBtn'),
  settingsToggleBtn: document.getElementById('settingsToggleBtn'),
  settingsDrawer: document.getElementById('settingsDrawer'),
  modelSelect: document.getElementById('modelSelect'),
  apiKeyInput: document.getElementById('apiKeyInput'),
  fallbackToggle: document.getElementById('fallbackToggle'),
  saveSettingsBtn: document.getElementById('saveSettingsBtn'),
  settingsSavedMsg: document.getElementById('settingsSavedMsg'),
  apiKeyAlert: document.getElementById('apiKeyAlert'),
  openSettingsQuickBtn: document.getElementById('openSettingsQuickBtn'),

  productSectionLabel: document.getElementById('productSectionLabel'),
  toggleManualBtn: document.getElementById('toggleManualBtn'),
  detectedProductView: document.getElementById('detectedProductView'),
  detectedStoreBadge: document.getElementById('detectedStoreBadge'),
  detectedPrice: document.getElementById('detectedPrice'),
  detectedTitle: document.getElementById('detectedTitle'),
  manualQueryView: document.getElementById('manualQueryView'),
  manualQueryInput: document.getElementById('manualQueryInput'),

  storesSectionLabel: document.getElementById('storesSectionLabel'),
  selectAllStoresBtn: document.getElementById('selectAllStoresBtn'),
  storeChips: document.getElementById('storeChips'),

  compareBtn: document.getElementById('compareBtn'),
  stopBtn: document.getElementById('stopBtn'),
  clearBtn: document.getElementById('clearBtn'),

  liveStatusBar: document.getElementById('liveStatusBar'),
  livePhaseText: document.getElementById('livePhaseText'),
  liveTimer: document.getElementById('liveTimer'),
  errorBanner: document.getElementById('errorBanner'),

  resultsSection: document.getElementById('resultsSection'),
  tabPricesBtn: document.getElementById('tabPricesBtn'),
  tabTraceBtn: document.getElementById('tabTraceBtn'),
  pricesCountBadge: document.getElementById('pricesCountBadge'),
  turnsCountBadge: document.getElementById('turnsCountBadge'),
  pricesPanel: document.getElementById('pricesPanel'),
  tracePanel: document.getElementById('tracePanel'),
  bestDealBanner: document.getElementById('bestDealBanner'),
  verdictCard: document.getElementById('verdictCard'),
  warningsBox: document.getElementById('warningsBox'),
  dealList: document.getElementById('dealList'),
  traceList: document.getElementById('traceList'),
  metricsFooter: document.getElementById('metricsFooter')
};

// ── UI State ─────────────────────────────────────────────────────────────────

const state = {
  settings: { ...DEFAULT_SETTINGS },
  storePrefs: {
    IN: getDefaultSelectedStoreIds('IN'),
    US: getDefaultSelectedStoreIds('US')
  },
  activeCountry: DEFAULT_COUNTRY,
  tabContext: null,
  manualMode: false,
  activeTab: 'prices', // 'prices' | 'trace'
  run: null,
  timerInterval: null
};

function sendBgMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Storage Helpers ──────────────────────────────────────────────────────────

async function loadLocalData() {
  const stored = await chrome.storage.local.get([
    STORAGE_KEY_SETTINGS,
    STORAGE_KEY_STORE_PREFS
  ]);
  state.settings = {
    ...DEFAULT_SETTINGS,
    ...(stored?.[STORAGE_KEY_SETTINGS] || {})
  };
  const savedPrefs = stored?.[STORAGE_KEY_STORE_PREFS] || {};
  state.storePrefs = {
    IN: Array.isArray(savedPrefs.IN) ? savedPrefs.IN : getDefaultSelectedStoreIds('IN'),
    US: Array.isArray(savedPrefs.US) ? savedPrefs.US : getDefaultSelectedStoreIds('US')
  };
}

async function saveStorePrefs() {
  await chrome.storage.local.set({ [STORAGE_KEY_STORE_PREFS]: state.storePrefs });
}

// ── Rendering ────────────────────────────────────────────────────────────────

function renderSettings() {
  el.modelSelect.innerHTML = MODELS.map(
    (m) =>
      `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)} (${escapeHtml(
        m.providerLabel
      )})</option>`
  ).join('');
  el.modelSelect.value = state.settings.modelId;
  el.apiKeyInput.value = state.settings.geminiApiKey || '';
  el.fallbackToggle.checked = state.settings.enableSearchFallback !== false;

  const hasKey = Boolean(String(state.settings.geminiApiKey || '').trim());
  el.apiKeyAlert.classList.toggle('hidden', hasKey);
}

function renderCountrySwitch() {
  el.countryInBtn.classList.toggle('active', state.activeCountry === 'IN');
  el.countryUsBtn.classList.toggle('active', state.activeCountry === 'US');
  const country = getCountryConfig(state.activeCountry);
  el.storesSectionLabel.textContent = `Choose ${country.name} (${country.symbol}) stores`;
}

function getCurrentStoreIdForActiveCountry() {
  if (state.manualMode) return null;
  const store = state.tabContext?.store;
  if (store && store.country === state.activeCountry && state.tabContext?.product?.detected) {
    return store.id;
  }
  return null;
}

function renderProductBanner() {
  const product = state.tabContext?.product;
  const store = state.tabContext?.store;
  const hasDetected = Boolean(product?.detected && product?.title);

  if (!hasDetected && !state.manualMode) {
    state.manualMode = true;
  }

  el.detectedProductView.classList.toggle('hidden', state.manualMode);
  el.manualQueryView.classList.toggle('hidden', !state.manualMode);

  if (state.manualMode) {
    el.productSectionLabel.textContent = 'Product to Compare (Manual)';
    el.toggleManualBtn.textContent = hasDetected ? 'Use active page' : 'Manual mode';
    el.toggleManualBtn.disabled = !hasDetected;
  } else {
    el.productSectionLabel.textContent = 'Detected on Active Tab';
    el.toggleManualBtn.textContent = 'Edit / Manual';
    el.toggleManualBtn.disabled = false;
    el.detectedStoreBadge.textContent = store ? store.name : 'Active Page';
    if (store?.color) {
      el.detectedStoreBadge.style.background = `${store.color}1a`;
      el.detectedStoreBadge.style.color = store.color;
    }
    el.detectedPrice.textContent = product.price
      ? formatPrice(product.price, product.country || state.activeCountry)
      : 'Price N/A';
    el.detectedTitle.textContent = product.title;
  }
}

function renderStoreChips() {
  const stores = getStoresForCountry(state.activeCountry);
  const currentStoreId = getCurrentStoreIdForActiveCountry();
  const selectedIds = new Set(state.storePrefs[state.activeCountry] || []);

  el.storeChips.innerHTML = stores
    .map((store) => {
      const isCurrent = store.id === currentStoreId;
      const isSelected = !isCurrent && selectedIds.has(store.id);
      const cls = isCurrent ? 'store-chip current' : isSelected ? 'store-chip selected' : 'store-chip';
      return `
        <button
          type="button"
          class="${cls}"
          data-store-id="${escapeHtml(store.id)}"
          ${isCurrent ? 'disabled' : ''}
        >
          <span class="dot" style="background:${escapeHtml(store.color)}"></span>
          <span>${escapeHtml(store.name)}</span>
          ${isCurrent ? '<span class="tag">Current</span>' : ''}
        </button>
      `;
    })
    .join('');

  el.storeChips.querySelectorAll('.store-chip:not(.current)').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-store-id');
      const list = new Set(state.storePrefs[state.activeCountry] || []);
      if (list.has(id)) list.delete(id);
      else list.add(id);
      state.storePrefs[state.activeCountry] = Array.from(list);
      await saveStorePrefs();
      renderStoreChips();
      updateActionButtons();
    });
  });
}

function getEffectiveTargetStoreIds() {
  const currentStoreId = getCurrentStoreIdForActiveCountry();
  const validIds = new Set(getStoresForCountry(state.activeCountry).map((s) => s.id));
  return (state.storePrefs[state.activeCountry] || []).filter(
    (id) => validIds.has(id) && id !== currentStoreId
  );
}

function updateActionButtons() {
  const isRunning = state.run?.status === 'running';
  const hasRun = Boolean(state.run);
  const hasKey = Boolean(String(state.settings.geminiApiKey || '').trim());
  const targetCount = getEffectiveTargetStoreIds().length;

  el.compareBtn.classList.toggle('hidden', isRunning);
  el.stopBtn.classList.toggle('hidden', !isRunning);
  el.clearBtn.classList.toggle('hidden', isRunning || !hasRun);

  el.compareBtn.disabled = !hasKey || targetCount === 0;
  el.compareBtn.textContent =
    targetCount > 0
      ? `Compare across ${targetCount} store${targetCount === 1 ? '' : 's'} with Agent`
      : 'Select at least 1 store above';
}

function setActiveResultsTab(tabName) {
  state.activeTab = tabName;
  const showPrices = tabName === 'prices';
  el.tabPricesBtn.classList.toggle('active', showPrices);
  el.tabTraceBtn.classList.toggle('active', !showPrices);
  el.tabPricesBtn.setAttribute('aria-selected', String(showPrices));
  el.tabTraceBtn.setAttribute('aria-selected', String(!showPrices));
  el.pricesPanel.classList.toggle('hidden', !showPrices);
  el.tracePanel.classList.toggle('hidden', showPrices);
}

function summarizeToolResult(call) {
  const res = call.result || {};
  if (res.ok === false) {
    return `Error: ${res.error || 'Tool returned an error.'}`;
  }
  if (call.name === 'get_active_product') {
    return `${res.store_name || 'Tab'}: "${(res.title || '').slice(0, 65)}" (${
      res.formatted_price || 'price N/A'
    })`;
  }
  if (call.name === 'search_ecommerce_store') {
    return `${res.store_name}: found ${res.result_count || 0} live listings`;
  }
  if (call.name === 'fallback_web_search') {
    return `${res.store_name} (Web Fallback): ${res.formatted_price || 'found'}`;
  }
  if (call.name === 'compare_and_rank_prices') {
    return res.best_deal
      ? `Best deal: ${res.best_deal.store_name} at ${res.best_deal.formatted_price}`
      : 'Ranked comparison ready';
  }
  return 'Completed';
}

function renderRunState() {
  const run = state.run;
  updateActionButtons();

  // Manage live elapsed timer
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }

  if (!run) {
    el.liveStatusBar.classList.add('hidden');
    el.errorBanner.classList.add('hidden');
    el.resultsSection.classList.add('hidden');
    return;
  }

  const isRunning = run.status === 'running';
  el.liveStatusBar.classList.toggle('hidden', !isRunning);
  if (isRunning) {
    el.livePhaseText.textContent = run.currentPhase || 'Running agent…';
    const updateTimer = () => {
      const secs = ((Date.now() - run.startedAt) / 1000).toFixed(1);
      el.liveTimer.textContent = `${secs}s`;
    };
    updateTimer();
    state.timerInterval = setInterval(updateTimer, 200);
  }

  // Error display
  if (run.status === 'error' && run.error) {
    el.errorBanner.textContent = run.error;
    el.errorBanner.classList.remove('hidden');
  } else {
    el.errorBanner.classList.add('hidden');
  }

  el.resultsSection.classList.remove('hidden');

  const ranked = run.comparison?.ranked_deals || [];
  const trace = run.trace || [];
  el.pricesCountBadge.textContent = String(ranked.length);
  el.turnsCountBadge.textContent = String(trace.length);

  // ── Render Comparison Panel ──
  const savings = run.comparison?.savings;
  const bestDeal = run.comparison?.best_deal;
  if (bestDeal) {
    if (savings?.isCurrentCheapest) {
      el.bestDealBanner.textContent = `✓ ${bestDeal.store_name} is already the lowest verified price (${bestDeal.formatted_price})`;
    } else if (savings && savings.amount > 0) {
      el.bestDealBanner.textContent = `💰 Best Deal: Save ${savings.formatted_amount} (${savings.pct}%) on ${bestDeal.store_name} (${bestDeal.formatted_price})`;
    } else {
      el.bestDealBanner.textContent = `💰 Lowest Price: ${bestDeal.store_name} at ${bestDeal.formatted_price}`;
    }
    el.bestDealBanner.classList.remove('hidden');
  } else {
    el.bestDealBanner.classList.add('hidden');
  }

  if (run.finalAnswer) {
    const schemaBadge = run.schemaStatus?.valid
      ? `<span class="badge best">${
          run.schemaStatus.retried ? 'Valid JSON · Retried once' : 'Valid JSON · 1st try'
        }</span>`
      : run.schemaStatus
        ? `<span class="badge warn">Schema mismatch</span>`
        : '';
    const caveatsHtml =
      run.finalStructured?.caveats?.length > 0
        ? `<div class="deal-note" style="margin-top:5px">Notes: ${escapeHtml(
            run.finalStructured.caveats.join(' · ')
          )}</div>`
        : '';
    const jsonToggle = run.finalStructured
      ? `<details class="tool-details" style="margin-top:6px"><summary>Show validated JSON (schema.js)</summary><pre class="tool-json">${escapeHtml(
          JSON.stringify(run.finalStructured, null, 2)
        )}</pre></details>`
      : '';
    el.verdictCard.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px">
        <strong>Agent Verdict</strong>
        ${schemaBadge}
      </div>
      <div>${escapeHtml(run.finalAnswer)}</div>
      ${caveatsHtml}
      ${jsonToggle}
    `;
    el.verdictCard.classList.remove('hidden');
  } else {
    el.verdictCard.classList.add('hidden');
  }

  const warnings = run.comparison?.warnings || [];
  if (warnings.length > 0) {
    el.warningsBox.innerHTML = warnings.map((w) => `<div>⚠ ${escapeHtml(w)}</div>`).join('');
    el.warningsBox.classList.remove('hidden');
  } else {
    el.warningsBox.classList.add('hidden');
  }

  if (ranked.length === 0) {
    el.dealList.innerHTML = `<div class="verdict-card">${
      isRunning
        ? 'Agent is gathering live prices… Switch to <strong>Reasoning Chain</strong> to watch each turn live.'
        : 'No ranked offers available yet. Check the <strong>Reasoning Chain</strong> tab for details.'
    }</div>`;
  } else {
    el.dealList.innerHTML = ranked
      .map((item) => {
        const isBest =
          bestDeal &&
          item.storeId === bestDeal.store_id &&
          item.price === bestDeal.price &&
          (item.isCurrentStore || item.matchType === 'exact_match');

        const priceText =
          item.price && item.price > 0
            ? formatPrice(item.price, run.countryCode || state.activeCountry)
            : '—';

        const badges = [];
        if (isBest) badges.push('<span class="badge best">Best Deal</span>');
        if (item.isCurrentStore) badges.push('<span class="badge current">Current Store</span>');
        if (item.source === 'live_tab') badges.push('<span class="badge">Live Tab</span>');
        if (item.source === 'web_fallback')
          badges.push('<span class="badge fallback">Web Fallback</span>');
        if (item.matchType === 'variant_mismatch')
          badges.push('<span class="badge warn">Variant Diff</span>');
        if (item.status === 'blocked') badges.push('<span class="badge warn">Bot Check</span>');
        if (item.status === 'not_found') badges.push('<span class="badge">Not Found</span>');
        if (item.status === 'error') badges.push('<span class="badge warn">Error</span>');

        const deltaHtml = item.delta
          ? `<div class="deal-delta ${escapeHtml(item.delta.direction)}">${escapeHtml(
              item.delta.label
            )}</div>`
          : '';

        return `
          <article class="deal-card ${isBest ? 'is-best' : ''}">
            <div class="deal-top">
              <div class="deal-store">
                <span class="dot" style="background:${escapeHtml(item.storeColor || '#64748b')}"></span>
                <span>${escapeHtml(item.storeName)}</span>
              </div>
              <div class="deal-price-col">
                <div class="deal-price">${escapeHtml(priceText)}</div>
                ${deltaHtml}
              </div>
            </div>
            <div class="deal-title">${escapeHtml(item.title || '')}</div>
            ${item.note ? `<div class="deal-note">${escapeHtml(item.note)}</div>` : ''}
            <div class="deal-bottom">
              <div class="badges">${badges.join('')}</div>
              ${
                item.url
                  ? `<a class="open-link" href="${escapeHtml(
                      item.url
                    )}" target="_blank" rel="noreferrer">Open ↗</a>`
                  : ''
              }
            </div>
          </article>
        `;
      })
      .join('');
  }

  // ── Render Reasoning Chain Panel ──
  if (trace.length === 0) {
    el.traceList.innerHTML = `<div class="verdict-card">Waiting for Turn 1 response from Gemini…</div>`;
  } else {
    el.traceList.innerHTML = trace
      .map((step) => {
        const toolsHtml = (step.toolCalls || [])
          .map((call) => {
            const summary = summarizeToolResult(call);
            const argsStr = JSON.stringify(call.args || {});
            const resultJson = JSON.stringify(call.result || {}, null, 2);
            return `
              <div class="tool-box ${call.ok ? '' : 'is-error'}">
                <div class="tool-head">
                  <span class="tool-name">🔧 ${escapeHtml(call.name)}</span>
                  <span class="tool-status ${call.ok ? 'ok' : 'err'}">
                    ${call.ok ? 'OK' : 'Error'} · ${call.durationMs}ms
                  </span>
                </div>
                <div class="tool-args">Args: ${escapeHtml(argsStr)}</div>
                <div class="tool-result-summary">📦 ${escapeHtml(summary)}</div>
                <details class="tool-details">
                  <summary>Inspect raw tool result JSON</summary>
                  <pre class="tool-json">${escapeHtml(resultJson)}</pre>
                </details>
              </div>
            `;
          })
          .join('');

        const schemaValidationHtml = step.schemaValidation
          ? step.schemaValidation.valid
            ? `<div class="tool-box"><div class="tool-head"><span class="tool-name">📋 schema.js contract</span><span class="tool-status ok">${
                step.schemaValidation.retried ? 'Valid JSON · Retried' : 'Valid JSON'
              }</span></div></div>`
            : `<div class="tool-box is-error"><div class="tool-head"><span class="tool-name">📋 schema.js contract</span><span class="tool-status err">${
                step.schemaValidation.retrying ? 'Failed · Retrying 1x' : 'Invalid'
              }</span></div><div class="tool-result-summary">${escapeHtml(
                step.schemaValidation.error || ''
              )}</div></div>`
          : '';

        return `
          <article class="turn-card ${step.isFinal ? 'is-final' : ''}">
            <div class="turn-header">
              <span class="turn-title">
                Turn ${step.turn} ${step.isFinal ? '· ✅ Final Answer' : ''}
              </span>
              <span class="turn-meta">
                History: ${step.historyMessageCount} msg${
                  step.historyMessageCount === 1 ? '' : 's'
                } · ${(step.latencyMs / 1000).toFixed(1)}s
              </span>
            </div>
            ${
              step.reasoning
                ? `<div class="turn-thought">💭 ${escapeHtml(step.reasoning)}</div>`
                : ''
            }
            ${toolsHtml}
            ${schemaValidationHtml}
          </article>
        `;
      })
      .join('');
  }

  // ── Render Metrics Footer ──
  if (run.metrics) {
    const m = run.metrics;
    const totalTokens = (m.inputTokens || 0) + (m.outputTokens || 0);
    el.metricsFooter.textContent = `${m.turns} turns · ${m.toolCallCount} tool calls · ${totalTokens.toLocaleString()} tokens · ~$${(
      m.estimatedCostUsd || 0
    ).toFixed(4)} · ${(m.totalDurationMs / 1000).toFixed(1)}s`;
    el.metricsFooter.classList.remove('hidden');
  } else {
    el.metricsFooter.classList.add('hidden');
  }
}

// ── Event Listeners ──────────────────────────────────────────────────────────

function wireEvents() {
  const switchCountry = (countryCode) => {
    state.activeCountry = countryCode;
    renderCountrySwitch();
    renderProductBanner();
    renderStoreChips();
    updateActionButtons();
  };

  el.countryInBtn.addEventListener('click', () => switchCountry('IN'));
  el.countryUsBtn.addEventListener('click', () => switchCountry('US'));

  const toggleSettings = () => {
    el.settingsDrawer.classList.toggle('hidden');
  };
  el.settingsToggleBtn.addEventListener('click', toggleSettings);
  el.openSettingsQuickBtn.addEventListener('click', () => {
    el.settingsDrawer.classList.remove('hidden');
    el.apiKeyInput.focus();
  });

  el.saveSettingsBtn.addEventListener('click', async () => {
    state.settings = {
      ...state.settings,
      modelId: el.modelSelect.value,
      geminiApiKey: el.apiKeyInput.value.trim(),
      enableSearchFallback: el.fallbackToggle.checked
    };
    await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: state.settings });
    renderSettings();
    updateActionButtons();
    el.settingsSavedMsg.classList.remove('hidden');
    setTimeout(() => el.settingsSavedMsg.classList.add('hidden'), 1800);
  });

  el.toggleManualBtn.addEventListener('click', () => {
    state.manualMode = !state.manualMode;
    renderProductBanner();
    renderStoreChips();
    updateActionButtons();
    if (state.manualMode) el.manualQueryInput.focus();
  });

  el.selectAllStoresBtn.addEventListener('click', async () => {
    const stores = getStoresForCountry(state.activeCountry);
    state.storePrefs[state.activeCountry] = stores.map((s) => s.id);
    await saveStorePrefs();
    renderStoreChips();
    updateActionButtons();
  });

  el.tabPricesBtn.addEventListener('click', () => setActiveResultsTab('prices'));
  el.tabTraceBtn.addEventListener('click', () => setActiveResultsTab('trace'));

  el.compareBtn.addEventListener('click', async () => {
    const manualQuery = state.manualMode ? el.manualQueryInput.value.trim() : '';
    if (state.manualMode && manualQuery.length < 2) {
      el.errorBanner.textContent = 'Enter a product name to compare (e.g. "Apple iPhone 15 128GB").';
      el.errorBanner.classList.remove('hidden');
      el.manualQueryInput.focus();
      return;
    }

    el.errorBanner.classList.add('hidden');
    setActiveResultsTab('trace'); // Watch the live Reasoning Chain unfold turn by turn!

    try {
      const resp = await sendBgMessage({
        type: 'START_AGENT_RUN',
        payload: {
          tabId: state.tabContext?.tabId || null,
          countryCode: state.activeCountry,
          selectedStoreIds: getEffectiveTargetStoreIds(),
          currentStoreId: getCurrentStoreIdForActiveCountry(),
          manualQuery
        }
      });
      if (!resp?.ok) {
        throw new Error(resp?.error || 'Could not start agent.');
      }
      state.run = resp.run;
      renderRunState();
    } catch (err) {
      el.errorBanner.textContent = err?.message || String(err);
      el.errorBanner.classList.remove('hidden');
    }
  });

  el.stopBtn.addEventListener('click', async () => {
    await sendBgMessage({ type: 'STOP_AGENT_RUN' });
  });

  el.clearBtn.addEventListener('click', async () => {
    await sendBgMessage({ type: 'CLEAR_RUN_STATE' });
    state.run = null;
    renderRunState();
  });

  // Receive live run updates broadcast from background.js
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'AGENT_RUN_UPDATE') {
      const prevStatus = state.run?.status;
      state.run = message.run;
      // Auto-switch to Comparison tab once the agent completes with ranked deals
      if (
        prevStatus === 'running' &&
        state.run?.status === 'done' &&
        state.run?.comparison?.ranked_deals?.length > 0
      ) {
        setActiveResultsTab('prices');
      }
      renderRunState();
    }
  });
}

// ── Init ─────────────────────────────────────────────────────────────────────

async function init() {
  await loadLocalData();
  renderSettings();
  wireEvents();

  // Inspect active tab to auto-detect country (IN vs US) and product
  try {
    const tabResp = await sendBgMessage({ type: 'GET_ACTIVE_TAB_CONTEXT' });
    if (tabResp?.ok && tabResp.context) {
      state.tabContext = tabResp.context;
      if (tabResp.context.country === 'IN' || tabResp.context.country === 'US') {
        state.activeCountry = tabResp.context.country;
      }
      state.manualMode = !tabResp.context.product?.detected;
    } else {
      state.manualMode = true;
    }
  } catch {
    state.manualMode = true;
  }

  renderCountrySwitch();
  renderProductBanner();
  renderStoreChips();

  // Restore any ongoing or recent agent run from background session state
  try {
    const runResp = await sendBgMessage({ type: 'GET_RUN_STATE' });
    if (runResp?.ok && runResp.run) {
      state.run = runResp.run;
      if (state.run.status === 'running') {
        setActiveResultsTab('trace');
      } else if (state.run.comparison?.ranked_deals?.length > 0) {
        setActiveResultsTab('prices');
      }
    }
  } catch {
    // Ignore
  }

  renderRunState();
}

init();
