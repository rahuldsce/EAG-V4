/**
 * PriceScout Agent — Step 4A: Manifest V3 Background Service Worker.
 *
 * Why run the agent in `background.js` instead of `popup.js`?
 *  1. Chrome closes the popup if you click outside — running here keeps the multi-turn
 *     agent loop alive and lets you reopen the popup to see live progress or results.
 *  2. Owns the real Chrome tab adapters:
 *     - `inspectTabProduct(tabId)`: reads the active shopping tab DOM
 *     - `searchStoreInBackgroundTab(store, query)`: opens a temporary background tab,
 *       waits for product cards to render, extracts listings, and ALWAYS closes the tab.
 */

import {
  DEFAULT_SETTINGS,
  STORAGE_KEY_ACTIVE_RUN,
  STORAGE_KEY_SETTINGS
} from './models.js';
import { detectStoreFromUrl } from './stores.js';
import {
  extractActiveProductFromDocument,
  extractSearchResultsFromDocument
} from './extractors.js';
import { runPriceScoutAgent } from './agent.js';

const TAB_LOAD_TIMEOUT_MS = 10_000;
const DOM_HYDRATE_TIMEOUT_MS = 6_000;
const DOM_POLL_INTERVAL_MS = 700;

let activeAbortController = null;
let currentRunState = null;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function saveRunState(state) {
  currentRunState = state;
  try {
    if (chrome.storage?.session) {
      await chrome.storage.session.set({ [STORAGE_KEY_ACTIVE_RUN]: state });
    }
  } catch {
    // Ignore session storage errors
  }
  try {
    chrome.runtime.sendMessage({ type: 'AGENT_RUN_UPDATE', run: state }, () => {
      // Ignore "Receiving end does not exist" when popup is closed
      void chrome.runtime.lastError;
    });
  } catch {
    // Ignore broadcast errors
  }
}

async function loadRunState() {
  if (currentRunState) return currentRunState;
  try {
    if (chrome.storage?.session) {
      const stored = await chrome.storage.session.get(STORAGE_KEY_ACTIVE_RUN);
      currentRunState = stored?.[STORAGE_KEY_ACTIVE_RUN] || null;
    }
  } catch {
    // Ignore
  }
  return currentRunState;
}

async function loadSettings() {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
    return {
      ...DEFAULT_SETTINGS,
      ...(stored?.[STORAGE_KEY_SETTINGS] || {})
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/**
 * Inspects a specific Chrome tab to detect store, country (IN/US), and product metadata.
 */
async function inspectTabProduct(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const url = tab?.url || '';
  const detected = detectStoreFromUrl(url);

  const baseInfo = {
    tabId,
    url,
    store: detected.store
      ? {
          id: detected.store.id,
          name: detected.store.name,
          country: detected.store.country,
          color: detected.store.color
        }
      : null,
    country: detected.country,
    isProductPage: detected.isProductPage,
    product: null
  };

  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
    return baseInfo;
  }

  // Only inject DOM extractor on supported store pages
  if (!detected.store) {
    return baseInfo;
  }

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: extractActiveProductFromDocument,
      args: [detected.store.id]
    });
    const raw = results?.[0]?.result || null;
    if (raw) {
      baseInfo.product = {
        ...raw,
        storeId: detected.store.id,
        storeName: detected.store.name,
        country: detected.store.country
      };
    }
  } catch (err) {
    baseInfo.inspectError = err?.message || String(err);
  }

  return baseInfo;
}

/**
 * Waits for a Chrome tab to reach `status === 'complete'` (or timeout/abort).
 */
function waitForTabComplete(tabId, timeoutMs, signal) {
  return new Promise((resolve) => {
    let settled = false;

    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(outcome);
    };

    const onUpdated = (updatedId, info) => {
      if (updatedId === tabId && info.status === 'complete') {
        finish('complete');
      }
    };

    const onAbort = () => finish('aborted');

    const timer = setTimeout(() => finish('timeout'), timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    if (signal) {
      if (signal.aborted) {
        finish('aborted');
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    // Handle case where tab already finished loading before listener attached
    chrome.tabs
      .get(tabId)
      .then((t) => {
        if (t?.status === 'complete') finish('complete');
      })
      .catch(() => finish('error'));
  });
}

/**
 * Opens an inactive background Chrome tab on a store's search page, waits for SPA
 * product cards to render, extracts top listings, and ALWAYS closes the tab cleanly.
 */
async function searchStoreInBackgroundTab(store, query, signal) {
  const searchUrl = store.buildSearchUrl(query);
  let tempTabId = null;

  try {
    if (signal?.aborted) {
      return { status: 'aborted', candidates: [] };
    }

    const tab = await chrome.tabs.create({
      url: searchUrl,
      active: false
    });
    tempTabId = tab.id;

    const loadStatus = await waitForTabComplete(tempTabId, TAB_LOAD_TIMEOUT_MS, signal);
    if (loadStatus === 'aborted') {
      return { status: 'aborted', candidates: [] };
    }

    // Poll briefly so JS-rendered SPAs (Flipkart, Tata CLiQ, Croma, Walmart, Target) hydrate cards
    const deadline = Date.now() + DOM_HYDRATE_TIMEOUT_MS;
    let lastResult = { status: 'empty', candidates: [], reason: 'No product cards rendered.' };

    while (Date.now() < deadline) {
      if (signal?.aborted) {
        return { status: 'aborted', candidates: [] };
      }

      try {
        const execResults = await chrome.scripting.executeScript({
          target: { tabId: tempTabId },
          func: extractSearchResultsFromDocument,
          args: [store.id, 8]
        });
        const extracted = execResults?.[0]?.result;
        if (extracted) {
          lastResult = extracted;
          if (extracted.status === 'blocked' || extracted.status === 'ok') {
            return extracted;
          }
        }
      } catch {
        // Tab may still be navigating/hydrating; retry until deadline
      }

      await delay(DOM_POLL_INTERVAL_MS);
    }

    if (loadStatus === 'timeout' && lastResult.status !== 'ok') {
      return {
        status: 'timeout',
        reason: 'Search page timed out before rendering listings.',
        candidates: []
      };
    }

    return lastResult;
  } finally {
    if (tempTabId !== null) {
      chrome.tabs.remove(tempTabId).catch(() => {});
    }
  }
}

/**
 * Starts a live multi-turn agent comparison run and streams state updates to the popup.
 */
async function startAgentRun(payload) {
  // Cancel any previous in-flight run
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }

  const settings = await loadSettings();
  if (!settings.geminiApiKey) {
    throw new Error('Add your Gemini API key in Settings (⚙) first.');
  }

  const controller = new AbortController();
  activeAbortController = controller;

  const {
    tabId,
    countryCode = 'IN',
    selectedStoreIds = [],
    currentStoreId = null,
    manualQuery = ''
  } = payload || {};

  const runState = {
    id: `run_${Date.now()}`,
    status: 'running',
    startedAt: Date.now(),
    finishedAt: null,
    tabId,
    countryCode,
    modelId: settings.modelId,
    selectedStoreIds,
    currentStoreId,
    manualQuery,
    currentPhase: 'Starting Turn 1…',
    activeTurn: 1,
    historyMessageCount: 1,
    activeTool: null,
    detectedProduct: null,
    comparison: null,
    finalAnswer: '',
    finalStructured: null,
    schemaStatus: null,
    trace: [],
    metrics: null,
    error: ''
  };

  await saveRunState(runState);

  // Fire-and-forget async loop so the message response returns immediately
  (async () => {
    try {
      const result = await runPriceScoutAgent({
        modelId: settings.modelId,
        apiKey: settings.geminiApiKey,
        countryCode,
        selectedStoreIds,
        currentStoreId,
        manualQuery,
        enableSearchFallback: settings.enableSearchFallback !== false,
        signal: controller.signal,
        adapters: {
          getActiveProduct: async () => {
            if (!tabId) return null;
            const info = await inspectTabProduct(tabId);
            return info.product;
          },
          searchStoreTab: async (store, query) =>
            searchStoreInBackgroundTab(store, query, controller.signal)
        },
        onEvent: (event) => {
          if (event.type === 'turn_start') {
            runState.activeTurn = event.turn;
            runState.historyMessageCount = event.historyMessageCount;
            runState.activeTool = null;
            runState.currentPhase = `Turn ${event.turn}: Asking Gemini (carrying ${event.historyMessageCount} msg${
              event.historyMessageCount === 1 ? '' : 's'
            })…`;
            void saveRunState({ ...runState, trace: [...runState.trace] });
          } else if (event.type === 'tool_start') {
            runState.activeTool = { name: event.toolName, args: event.args };
            runState.currentPhase = `Turn ${event.turn}: Running tool ${event.toolName}…`;
            void saveRunState({ ...runState, trace: [...runState.trace] });
          } else if (event.type === 'tool_result') {
            runState.activeTool = null;
            if (event.callRecord?.name === 'get_active_product' && event.callRecord.ok) {
              runState.detectedProduct = event.callRecord.result;
            }
            if (event.callRecord?.name === 'compare_and_rank_prices' && event.callRecord.ok) {
              runState.comparison = event.callRecord.result;
            }
            void saveRunState({ ...runState, trace: [...runState.trace] });
          } else if (event.type === 'turn_complete') {
            runState.trace = [...runState.trace, event.turnRecord];
            void saveRunState({ ...runState });
          }
        }
      });

      runState.status = result.status === 'aborted' ? 'stopped' : 'done';
      runState.finishedAt = Date.now();
      runState.activeTool = null;
      runState.detectedProduct = result.detectedProduct || runState.detectedProduct;
      runState.comparison = result.comparison || runState.comparison;
      runState.finalAnswer = result.finalAnswer;
      runState.finalStructured = result.finalStructured || null;
      runState.schemaStatus = result.schemaStatus || null;
      runState.trace = result.trace;
      runState.historyMessageCount = result.historyLength;
      runState.metrics = result.metrics;
      runState.currentPhase =
        runState.status === 'stopped' ? 'Stopped by user.' : 'Price comparison complete.';
      await saveRunState({ ...runState });
    } catch (err) {
      const wasAborted = controller.signal.aborted || err?.name === 'AbortError';
      runState.status = wasAborted ? 'stopped' : 'error';
      runState.finishedAt = Date.now();
      runState.activeTool = null;
      runState.error = wasAborted ? '' : err?.message || String(err);
      runState.currentPhase = wasAborted ? 'Stopped by user.' : 'Agent encountered an error.';
      await saveRunState({ ...runState });
    } finally {
      if (activeAbortController === controller) {
        activeAbortController = null;
      }
    }
  })();

  return runState;
}

// ── Chrome Message Router ────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      if (message?.type === 'GET_ACTIVE_TAB_CONTEXT') {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        const activeTab = tabs?.[0];
        if (!activeTab?.id) {
          sendResponse({ ok: true, context: null });
          return;
        }
        const context = await inspectTabProduct(activeTab.id);
        sendResponse({ ok: true, context });
        return;
      }

      if (message?.type === 'GET_RUN_STATE') {
        const run = await loadRunState();
        sendResponse({ ok: true, run });
        return;
      }

      if (message?.type === 'START_AGENT_RUN') {
        const run = await startAgentRun(message.payload);
        sendResponse({ ok: true, run });
        return;
      }

      if (message?.type === 'STOP_AGENT_RUN') {
        if (activeAbortController) {
          activeAbortController.abort();
        }
        sendResponse({ ok: true });
        return;
      }

      if (message?.type === 'CLEAR_RUN_STATE') {
        if (activeAbortController) {
          activeAbortController.abort();
        }
        await saveRunState(null);
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false, error: `Unknown message type: ${message?.type}` });
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();

  return true; // Keep message channel open for async response
});
