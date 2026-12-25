/**
 * QuickRate AI — Streaming LLM client (Gemini Flash & Claude Haiku) with
 * JSON schema validation and automatic single-retry with error feedback.
 */

import { estimateCostUsd, getModelConfig } from './models.js';
import {
  GEMINI_RESPONSE_SCHEMA,
  buildRetryPrompt,
  buildSystemPrompt,
  validateCurrencyResponse
} from './schema.js';

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Reads an HTTP SSE response stream (`text/event-stream`) and invokes `onData(payload)`
 * for each `data:` payload line (ignoring empty lines, comments, and `[DONE]`).
 */
export async function consumeSseStream(response, onData) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    throw new Error('Streaming response body is unavailable.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const processBuffer = (flushAll = false) => {
    const lines = buffer.split(/\r?\n/);
    buffer = flushAll ? '' : lines.pop() ?? '';

    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      onData(payload);
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      processBuffer(false);
    }
    buffer += decoder.decode();
    if (buffer.trim().length > 0) {
      processBuffer(true);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore release errors when stream already closed
    }
  }
}

async function readErrorBody(response) {
  try {
    const text = await response.text();
    if (!text) return `HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(text);
      const msg =
        parsed?.error?.message ||
        parsed?.message ||
        (typeof parsed?.error === 'string' ? parsed.error : null);
      return msg ? `HTTP ${response.status}: ${msg}` : `HTTP ${response.status}: ${text.slice(0, 200)}`;
    } catch {
      return `HTTP ${response.status}: ${text.slice(0, 200)}`;
    }
  } catch {
    return `HTTP ${response.status}`;
  }
}

export const DEFAULT_TIMEOUT_MS = 30_000;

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

/**
 * Streams a reply from Google Gemini via `streamGenerateContent?alt=sse`.
 */
export async function streamGemini({
  modelId,
  apiKey,
  systemPrompt,
  userPrompt,
  onChunk,
  onThinking,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  useNativeJsonMode = true
}) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelId
  )}:streamGenerateContent?alt=sse`;

  const isGemini3OrNewer = /^gemini-[34]/.test(modelId);
  const generationConfig = {
    maxOutputTokens: 4096
  };

  // Gemini 3+ ignores deprecated temperature; keep it for Gemini 2.5
  if (!isGemini3OrNewer) {
    generationConfig.temperature = 0.1;
  }

  if (useNativeJsonMode) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = GEMINI_RESPONSE_SCHEMA;
  }

  // Control thinking so streaming begins quickly instead of stalling silently
  if (modelId.startsWith('gemini-2.5-')) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  } else if (modelId.startsWith('gemini-3.') && modelId.includes('flash-lite')) {
    generationConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
  } else if (isGemini3OrNewer) {
    generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
  }

  const body = {
    system_instruction: {
      parts: [{ text: systemPrompt }]
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userPrompt }]
      }
    ],
    generationConfig
  };

  const startedAt = nowMs();
  let ttftMs = null;
  let fullText = '';
  let inputTokens = 0;
  let outputTokens = 0;

  const guard = createTimeoutSignal(signal, timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(body),
      signal: guard.signal
    });

    if (!response.ok) {
      throw new Error(`Gemini API error — ${await readErrorBody(response)}`);
    }

    await consumeSseStream(response, (payload) => {
      let chunk;
      try {
        chunk = JSON.parse(payload);
      } catch {
        return;
      }

      if (chunk?.error?.message) {
        throw new Error(`Gemini stream error: ${chunk.error.message}`);
      }

      const parts = chunk?.candidates?.[0]?.content?.parts;
      if (Array.isArray(parts)) {
        for (const part of parts) {
          if (part?.thought) {
            onThinking?.();
            continue;
          }
          if (typeof part?.text === 'string' && part.text.length > 0) {
            if (ttftMs === null) {
              ttftMs = Math.round(nowMs() - startedAt);
            }
            fullText += part.text;
            onChunk?.(part.text, fullText);
          }
        }
      }

      const meta = chunk?.usageMetadata;
      if (meta && typeof meta === 'object') {
        if (typeof meta.promptTokenCount === 'number') {
          inputTokens = meta.promptTokenCount;
        }
        const cand = typeof meta.candidatesTokenCount === 'number' ? meta.candidatesTokenCount : 0;
        const thoughts = typeof meta.thoughtsTokenCount === 'number' ? meta.thoughtsTokenCount : 0;
        if (cand + thoughts > 0) {
          outputTokens = cand + thoughts;
        }
      }
    });
  } catch (err) {
    if (guard.didTimeout()) {
      throw new Error(
        `Request timed out after ${Math.round(timeoutMs / 1000)}s waiting for ${modelId}. Try switching to Gemini 3.5 Flash-Lite in Settings or retry.`
      );
    }
    throw err;
  } finally {
    guard.cleanup();
  }

  const latencyMs = Math.round(nowMs() - startedAt);
  return {
    text: fullText,
    ttftMs: ttftMs ?? latencyMs,
    latencyMs,
    usage: { inputTokens, outputTokens },
    modelId,
    provider: 'gemini'
  };
}

/**
 * Streams a reply from Anthropic Claude via `v1/messages` with `stream: true`.
 */
export async function streamAnthropic({
  modelId,
  apiKey,
  systemPrompt,
  userPrompt,
  onChunk,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch
}) {
  const url = 'https://api.anthropic.com/v1/messages';

  const body = {
    model: modelId,
    max_tokens: 1024,
    temperature: 0.1,
    stream: true,
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }]
  };

  const startedAt = nowMs();
  let ttftMs = null;
  let fullText = '';
  let inputTokens = 0;
  let outputTokens = 0;

  const guard = createTimeoutSignal(signal, timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify(body),
      signal: guard.signal
    });

    if (!response.ok) {
      throw new Error(`Anthropic API error — ${await readErrorBody(response)}`);
    }

    await consumeSseStream(response, (payload) => {
      let event;
      try {
        event = JSON.parse(payload);
      } catch {
        return;
      }

      if (event.type === 'error') {
        throw new Error(`Anthropic stream error: ${event?.error?.message || 'Unknown error'}`);
      }

      if (event.type === 'message_start') {
        const inTok = event?.message?.usage?.input_tokens;
        if (typeof inTok === 'number') {
          inputTokens = inTok;
        }
      } else if (event.type === 'content_block_delta') {
        if (event?.delta?.type === 'text_delta' && typeof event.delta.text === 'string' && event.delta.text.length > 0) {
          if (ttftMs === null) {
            ttftMs = Math.round(nowMs() - startedAt);
          }
          fullText += event.delta.text;
          onChunk?.(event.delta.text, fullText);
        }
      } else if (event.type === 'message_delta') {
        const outTok = event?.usage?.output_tokens;
        if (typeof outTok === 'number') {
          outputTokens = outTok;
        }
      }
    });
  } catch (err) {
    if (guard.didTimeout()) {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s waiting for ${modelId}.`);
    }
    throw err;
  } finally {
    guard.cleanup();
  }

  const latencyMs = Math.round(nowMs() - startedAt);
  return {
    text: fullText,
    ttftMs: ttftMs ?? latencyMs,
    latencyMs,
    usage: { inputTokens, outputTokens },
    modelId,
    provider: 'anthropic'
  };
}

/**
 * Dispatches a single streaming call to the configured provider (Gemini or Anthropic).
 */
export async function streamModelResponse(options) {
  const model = getModelConfig(options.modelId);
  if (!options.apiKey || !String(options.apiKey).trim()) {
    throw new Error(`Missing API key for ${model.label}.`);
  }

  const params = { ...options, modelId: model.id, apiKey: String(options.apiKey).trim() };
  if (model.provider === 'anthropic') {
    return streamAnthropic(params);
  }
  return streamGemini(params);
}

/**
 * Executes a streaming structured-JSON currency query with strict schema validation
 * and at most ONE automatic retry that includes the validation error message.
 *
 * @param {object} options
 * @param {string} options.prompt - User's natural-language currency query
 * @param {string} options.modelId - Model ID from `models.js`
 * @param {string} options.apiKey - API key for that model's provider
 * @param {Record<string, number>} [options.rates] - Live USD-based exchange rates
 * @param {string} [options.defaultTargetCurrency] - Fallback target currency (e.g. 'USD')
 * @param {(delta: string, fullText: string, meta: { attempt: number }) => void} [options.onChunk]
 * @param {(status: { phase: string, attempt: number, error?: string }) => void} [options.onStatus]
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.timeoutMs]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {boolean} [options.useNativeJsonMode]
 * @param {boolean} [options.simulateFirstFailure] - Optional demo toggle: injects a schema error on attempt 1 so real retry recovery can be observed
 */
export async function runStructuredCurrencyQuery({
  prompt,
  modelId,
  apiKey,
  rates = {},
  defaultTargetCurrency = 'USD',
  onChunk,
  onStatus,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  useNativeJsonMode = true,
  simulateFirstFailure = false
}) {
  const model = getModelConfig(modelId);
  const systemPrompt = buildSystemPrompt({
    rates,
    userPrompt: prompt,
    defaultTargetCurrency
  });

  const overallStart = nowMs();

  // Attempt 1
  onStatus?.({ phase: 'streaming', attempt: 1 });
  const attempt1 = await streamModelResponse({
    modelId: model.id,
    apiKey,
    systemPrompt,
    userPrompt: prompt,
    onThinking: () => onStatus?.({ phase: 'thinking', attempt: 1 }),
    onChunk: (delta, full) => onChunk?.(delta, full, { attempt: 1 }),
    signal,
    timeoutMs,
    fetchImpl,
    useNativeJsonMode
  });

  onStatus?.({ phase: 'validating', attempt: 1 });
  const attempt1Text = simulateFirstFailure
    ? JSON.stringify({ intent: 'convert', summary: 'Simulated invalid attempt 1 (missing required fields)' })
    : attempt1.text;

  const validation1 = validateCurrencyResponse(attempt1Text);

  if (validation1.ok) {
    const latencyMs = Math.round(nowMs() - overallStart);
    const usage = { ...attempt1.usage };
    return {
      ok: true,
      data: validation1.data,
      attempts: 1,
      firstTryValid: true,
      rawText: attempt1.text,
      validationErrors: [],
      ttftMs: attempt1.ttftMs,
      latencyMs,
      usage,
      costUsd: estimateCostUsd(model.id, usage.inputTokens, usage.outputTokens),
      modelId: model.id,
      provider: model.provider
    };
  }

  // Validation failed on Attempt 1 -> retry ONCE with the exact error message
  onStatus?.({
    phase: 'retrying',
    attempt: 2,
    error: validation1.errorMessage
  });

  const retryPrompt = buildRetryPrompt(prompt, attempt1Text, validation1.errorMessage);
  const attempt2 = await streamModelResponse({
    modelId: model.id,
    apiKey,
    systemPrompt,
    userPrompt: retryPrompt,
    onThinking: () => onStatus?.({ phase: 'thinking', attempt: 2 }),
    onChunk: (delta, full) => onChunk?.(delta, full, { attempt: 2 }),
    signal,
    timeoutMs,
    fetchImpl,
    useNativeJsonMode
  });

  onStatus?.({ phase: 'validating', attempt: 2 });
  const validation2 = validateCurrencyResponse(attempt2.text);

  const latencyMs = Math.round(nowMs() - overallStart);
  const usage = {
    inputTokens: attempt1.usage.inputTokens + attempt2.usage.inputTokens,
    outputTokens: attempt1.usage.outputTokens + attempt2.usage.outputTokens
  };
  const costUsd = estimateCostUsd(model.id, usage.inputTokens, usage.outputTokens);

  if (validation2.ok) {
    return {
      ok: true,
      data: validation2.data,
      attempts: 2,
      firstTryValid: false,
      rawText: attempt2.text,
      validationErrors: [validation1.errorMessage],
      ttftMs: attempt1.ttftMs,
      latencyMs,
      usage,
      costUsd,
      modelId: model.id,
      provider: model.provider
    };
  }

  return {
    ok: false,
    data: null,
    attempts: 2,
    firstTryValid: false,
    rawText: attempt2.text,
    validationErrors: [validation1.errorMessage, validation2.errorMessage],
    error: validation2.errorMessage,
    ttftMs: attempt1.ttftMs,
    latencyMs,
    usage,
    costUsd,
    modelId: model.id,
    provider: model.provider
  };
}
