/**
 * PriceScout Agent — Step 3A: Simple Gemini Multi-Turn Function-Calling Client.
 *
 * Two focused functions:
 *  1. `callGeminiAgentTurn`  — Sends the FULL growing `contents` history + `functionDeclarations`
 *                              for one turn of the agent loop.
 *  2. `runGroundedWebSearch` — Hybrid fallback helper using Gemini's `google_search` tool
 *                              (called only inside the `fallback_web_search` tool).
 */

import { getCountryConfig } from './stores.js';
import { parsePrice } from './priceUtils.js';

export const DEFAULT_TIMEOUT_MS = 30_000;

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function createTimeoutSignal(externalSignal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };
}

async function readErrorBody(response) {
  try {
    const text = await response.text();
    if (!text) return `HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(text);
      const msg = parsed?.error?.message || parsed?.message;
      return msg ? `HTTP ${response.status}: ${msg}` : `HTTP ${response.status}: ${text.slice(0, 200)}`;
    } catch {
      return `HTTP ${response.status}: ${text.slice(0, 200)}`;
    }
  } catch {
    return `HTTP ${response.status}`;
  }
}

function buildThinkingConfig(modelId) {
  if (modelId.startsWith('gemini-2.5-')) {
    return { thinkingBudget: 0 };
  }
  if (modelId.startsWith('gemini-3.') && modelId.includes('flash-lite')) {
    return { thinkingLevel: 'MINIMAL' };
  }
  if (/^gemini-[34]/.test(modelId)) {
    return { thinkingLevel: 'LOW' };
  }
  return null;
}

export function extractJsonFromText(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('Model returned an empty response.');
  }
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced && fenced[1]) {
      return JSON.parse(fenced[1].trim());
    }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error(`Could not parse JSON from model output: ${trimmed.slice(0, 140)}`);
  }
}

/**
 * Sends ONE turn of the multi-turn agent loop to Gemini.
 *
 * Notice how `contents` holds ALL previous turns:
 *   [ userQuery, modelTurn1, toolResults1, modelTurn2, toolResults2, ... ]
 *
 * We return `modelContent` verbatim (preserving Gemini 3 `thoughtSignature` metadata
 * on functionCall parts) so the caller can push it directly onto `contents`.
 */
export async function callGeminiAgentTurn({
  modelId,
  apiKey,
  systemPrompt,
  contents,
  toolDeclarations,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch
}) {
  if (!apiKey) {
    throw new Error('Missing Gemini API key. Open Settings (⚙) and add your key.');
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelId
  )}:generateContent`;

  const isGemini3OrNewer = /^gemini-[34]/.test(modelId);
  const generationConfig = {
    maxOutputTokens: 2048
  };
  if (!isGemini3OrNewer) {
    generationConfig.temperature = 0.2;
  }
  const thinkingConfig = buildThinkingConfig(modelId);
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig;
  }

  const body = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents,
    tools: [{ functionDeclarations: toolDeclarations }],
    generationConfig
  };

  const startedAt = nowMs();
  const timeout = createTimeoutSignal(signal, timeoutMs);

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(body),
      signal: timeout.signal
    });
  } catch (err) {
    timeout.cleanup();
    if (timeout.didTimeout()) {
      throw new Error(`Gemini turn timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  }

  try {
    if (!response.ok) {
      throw new Error(`Gemini API error (${await readErrorBody(response)})`);
    }

    const payload = await response.json();
    const candidate = payload?.candidates?.[0];
    const modelContent = candidate?.content || { role: 'model', parts: [] };
    const parts = Array.isArray(modelContent.parts) ? modelContent.parts : [];

    // Separate visible text reasoning from functionCall requests
    const reasoningText = parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('\n')
      .trim();

    const toolCalls = parts
      .filter((p) => p.functionCall && p.functionCall.name)
      .map((p) => ({
        name: p.functionCall.name,
        args: p.functionCall.args || {}
      }));

    const usage = {
      inputTokens: payload?.usageMetadata?.promptTokenCount || 0,
      outputTokens: payload?.usageMetadata?.candidatesTokenCount || 0
    };

    return {
      modelContent: {
        role: 'model',
        parts
      },
      reasoningText,
      toolCalls,
      usage,
      latencyMs: Math.round(nowMs() - startedAt)
    };
  } finally {
    timeout.cleanup();
  }
}

/**
 * Hybrid fallback search backed by Gemini's native `google_search` grounding tool.
 * Called ONLY when the agent invokes `fallback_web_search`.
 */
export async function runGroundedWebSearch({
  modelId,
  apiKey,
  store,
  productQuery,
  countryCode,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch
}) {
  if (!apiKey) {
    throw new Error('Missing Gemini API key.');
  }

  const country = getCountryConfig(countryCode);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelId
  )}:generateContent`;

  const isGemini3OrNewer = /^gemini-[34]/.test(modelId);
  const generationConfig = { maxOutputTokens: 1024 };
  if (!isGemini3OrNewer) {
    generationConfig.temperature = 0.1;
  }
  const thinkingConfig = buildThinkingConfig(modelId);
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig;
  }

  const prompt = [
    `Use Google Search to check the live price on ${store.name} (${store.domain}) in ${country.name} (${country.currency}) for:`,
    `Product: ${productQuery}`,
    `Suggested query: site:${store.domain} ${productQuery}`,
    '',
    'Rules:',
    `- Only report a price if an actual ${store.name} (${store.domain}) listing appears in search results.`,
    '- Never guess a price. If none is visible, set found=false and price=null.',
    '- Never match an accessory (case/cover/charger) for a main device.',
    '',
    'Reply ONLY with a JSON object:',
    '{ "found": true|false, "matchType": "exact_match"|"variant_mismatch"|"no_match", "title": "...", "price": 12345|null, "url": "https://...", "variantDifference": "", "reason": "..." }'
  ].join('\n');

  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    tools: [{ google_search: {} }],
    generationConfig
  };

  const startedAt = nowMs();
  const timeout = createTimeoutSignal(signal, timeoutMs);

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(body),
      signal: timeout.signal
    });
  } catch (err) {
    timeout.cleanup();
    if (timeout.didTimeout()) {
      throw new Error(`Google Search grounding timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  }

  try {
    if (!response.ok) {
      throw new Error(`Gemini Search Grounding error (${await readErrorBody(response)})`);
    }

    const payload = await response.json();
    const candidate = payload?.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    const text = parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');

    const parsed = extractJsonFromText(text);
    const chunks = candidate?.groundingMetadata?.groundingChunks || [];
    const groundedStoreUrl =
      chunks
        .map((ch) => ch?.web?.uri || '')
        .find((u) => u && u.toLowerCase().includes(store.domain.toLowerCase())) || '';

    const parsedPrice = parsePrice(parsed.price);
    const claimedUrl =
      typeof parsed.url === 'string' &&
      /^https?:\/\//i.test(parsed.url) &&
      parsed.url.toLowerCase().includes(store.domain.toLowerCase())
        ? parsed.url
        : '';

    const found = Boolean(parsed.found && parsedPrice && parsedPrice > 0);
    return {
      found,
      matchType: found
        ? parsed.matchType === 'variant_mismatch'
          ? 'variant_mismatch'
          : 'exact_match'
        : 'no_match',
      title: String(parsed.title || productQuery).slice(0, 220),
      price: found ? parsedPrice : null,
      url: claimedUrl || groundedStoreUrl || store.buildSearchUrl(productQuery),
      variantDifference: String(parsed.variantDifference || '').slice(0, 140),
      reason: String(
        parsed.reason || (found ? 'Found via Google Search grounding.' : 'No live price found.')
      ).slice(0, 180),
      usage: {
        inputTokens: payload?.usageMetadata?.promptTokenCount || 0,
        outputTokens: payload?.usageMetadata?.candidatesTokenCount || 0
      },
      latencyMs: Math.round(nowMs() - startedAt)
    };
  } finally {
    timeout.cleanup();
  }
}
