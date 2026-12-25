import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildRetryPrompt,
  buildSystemPrompt,
  validateCurrencyResponse
} from '../schema.js';
import {
  runStructuredCurrencyQuery,
  streamAnthropic,
  streamGemini
} from '../llm.js';

function makeSseResponse(chunks, status = 200) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    }
  });
  return {
    ok: status >= 200 && status < 300,
    status,
    body: stream,
    text: async () => chunks.join('')
  };
}

const VALID_PAYLOAD = {
  intent: 'sum',
  target_currency: 'INR',
  items: [
    {
      label: 'Euro cash',
      original_amount: 250,
      original_currency: 'EUR',
      converted_amount: 23206.52,
      rate_used: 92.8261
    },
    {
      label: 'British pounds',
      original_amount: 120,
      original_currency: 'GBP',
      converted_amount: 12972.15,
      rate_used: 108.101
    }
  ],
  total_in_target: 36178.67,
  summary: '€250 and £120 equal ₹36,178.67 in total at current mid-market rates.',
  assumptions: ['Calculated using live QuickRate USD cross-rates']
};

test('validateCurrencyResponse accepts valid convert/sum and unsupported JSON objects', () => {
  const res = validateCurrencyResponse(JSON.stringify(VALID_PAYLOAD));
  assert.equal(res.ok, true);
  assert.equal(res.data.intent, 'sum');
  assert.equal(res.data.target_currency, 'INR');
  assert.equal(res.data.items.length, 2);

  const unsupported = validateCurrencyResponse(
    JSON.stringify({
      intent: 'unsupported',
      target_currency: null,
      items: [],
      total_in_target: null,
      summary: 'I can only help with currency conversions and travel math.',
      assumptions: []
    })
  );
  assert.equal(unsupported.ok, true);
  assert.equal(unsupported.data.intent, 'unsupported');
});

test('validateCurrencyResponse rejects markdown fences, broken JSON, and schema violations', () => {
  const fenced = validateCurrencyResponse('```json\n' + JSON.stringify(VALID_PAYLOAD) + '\n```');
  assert.equal(fenced.ok, false);
  assert.match(fenced.errorMessage, /Invalid JSON syntax/i);

  const broken = validateCurrencyResponse('{"intent": "convert", ');
  assert.equal(broken.ok, false);
  assert.match(broken.errorMessage, /Invalid JSON syntax/i);

  const badFields = validateCurrencyResponse(
    JSON.stringify({
      intent: 'magic',
      target_currency: 'rupees',
      items: [],
      total_in_target: -5,
      summary: '',
      assumptions: 'none'
    })
  );
  assert.equal(badFields.ok, false);
  assert.ok(badFields.errors.length >= 5);
  assert.match(badFields.errorMessage, /intent/);
  assert.match(badFields.errorMessage, /target_currency/);
  assert.match(badFields.errorMessage, /total_in_target/);
});

test('buildSystemPrompt includes mentioned currency rates and buildRetryPrompt embeds error message', () => {
  const sys = buildSystemPrompt({
    rates: { USD: 1, EUR: 0.92, FJD: 2.25 },
    userPrompt: 'Convert 100 FJD to EUR',
    defaultTargetCurrency: 'USD'
  });
  assert.match(sys, /"FJD":2\.25/);
  assert.match(sys, /"EUR":0\.92/);

  const retry = buildRetryPrompt('Convert $50 to INR', '{"bad":true}', 'Missing "intent"');
  assert.match(retry, /Convert \$50 to INR/);
  assert.match(retry, /Missing "intent"/);
  assert.match(retry, /\{"bad":true\}/);
});

test('streamGemini parses SSE chunks incrementally, skips thought parts, and captures token usage', async () => {
  const fullJson = JSON.stringify(VALID_PAYLOAD);
  const mid = Math.floor(fullJson.length / 2);
  const part1 = fullJson.slice(0, mid);
  const part2 = fullJson.slice(mid);

  const sseFrame1 = `data: ${JSON.stringify({
    candidates: [{ content: { parts: [{ thought: true, text: 'internal reasoning' }, { text: part1 }] } }]
  })}\n\n`;
  const sseFrame2 = `data: ${JSON.stringify({
    candidates: [{ content: { parts: [{ text: part2 }] } }],
    usageMetadata: { promptTokenCount: 210, candidatesTokenCount: 95 }
  })}\n\n`;

  // Split SSE frames across arbitrary boundaries to test buffer handling
  const rawChunks = [sseFrame1.slice(0, 20), sseFrame1.slice(20) + sseFrame2.slice(0, 15), sseFrame2.slice(15)];

  let capturedHeaders;
  let capturedUrl;
  let capturedBody;
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = init.headers;
    capturedBody = JSON.parse(init.body);
    return makeSseResponse(rawChunks);
  };

  const deltas = [];
  const res = await streamGemini({
    modelId: 'gemini-2.5-flash',
    apiKey: 'test-gemini-key',
    systemPrompt: 'sys',
    userPrompt: 'user',
    onChunk: (delta) => deltas.push(delta),
    fetchImpl: mockFetch
  });

  assert.match(capturedUrl, /gemini-2\.5-flash:streamGenerateContent\?alt=sse/);
  assert.equal(capturedHeaders['x-goog-api-key'], 'test-gemini-key');
  assert.equal(capturedBody.generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(deltas, [part1, part2]);
  assert.equal(res.text, fullJson);
  assert.equal(res.usage.inputTokens, 210);
  assert.equal(res.usage.outputTokens, 95);
});

test('streamAnthropic parses Claude SSE events and sends browser-access header', async () => {
  const fullJson = JSON.stringify(VALID_PAYLOAD);
  const p1 = fullJson.slice(0, 40);
  const p2 = fullJson.slice(40);

  const rawChunks = [
    `event: message_start\ndata: ${JSON.stringify({
      type: 'message_start',
      message: { usage: { input_tokens: 320 } }
    })}\n\n`,
    `event: content_block_delta\ndata: ${JSON.stringify({
      type: 'content_block_delta',
      delta: { type: 'text_delta', text: p1 }
    })}\n\n`,
    `event: content_block_delta\ndata: ${JSON.stringify({
      type: 'content_block_delta',
      delta: { type: 'text_delta', text: p2 }
    })}\n\n`,
    `event: message_delta\ndata: ${JSON.stringify({
      type: 'message_delta',
      usage: { output_tokens: 140 }
    })}\n\n`
  ];

  let capturedHeaders;
  const mockFetch = async (_url, init) => {
    capturedHeaders = init.headers;
    return makeSseResponse(rawChunks);
  };

  const deltas = [];
  const res = await streamAnthropic({
    modelId: 'claude-haiku-4-5-20251001',
    apiKey: 'test-ant-key',
    systemPrompt: 'sys',
    userPrompt: 'user',
    onChunk: (delta) => deltas.push(delta),
    fetchImpl: mockFetch
  });

  assert.equal(capturedHeaders['x-api-key'], 'test-ant-key');
  assert.equal(capturedHeaders['anthropic-dangerous-direct-browser-access'], 'true');
  assert.deepEqual(deltas, [p1, p2]);
  assert.equal(res.text, fullJson);
  assert.equal(res.usage.inputTokens, 320);
  assert.equal(res.usage.outputTokens, 140);
});

test('runStructuredCurrencyQuery succeeds on attempt 1 without retrying', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return makeSseResponse([
      `data: ${JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(VALID_PAYLOAD) }] } }],
        usageMetadata: { promptTokenCount: 180, candidatesTokenCount: 90 }
      })}\n\n`
    ]);
  };

  const result = await runStructuredCurrencyQuery({
    prompt: '€250 + £120 in INR',
    modelId: 'gemini-2.5-flash',
    apiKey: 'gm-key',
    rates: { USD: 1, EUR: 0.92, GBP: 0.79, INR: 85.4 },
    fetchImpl: mockFetch
  });

  assert.equal(calls, 1);
  assert.equal(result.ok, true);
  assert.equal(result.attempts, 1);
  assert.equal(result.firstTryValid, true);
  assert.equal(result.data.total_in_target, 36178.67);
  assert.ok(result.costUsd > 0);
});

test('runStructuredCurrencyQuery retries once with validation error message and recovers', async () => {
  const sentPrompts = [];
  let calls = 0;

  const mockFetch = async (_url, init) => {
    calls += 1;
    const body = JSON.parse(init.body);
    sentPrompts.push(body.messages[0].content);

    const replyText =
      calls === 1
        ? '{"intent":"convert","target_currency":"BAD_CODE","items":[],"total_in_target":"oops","summary":"bad","assumptions":[]}'
        : JSON.stringify(VALID_PAYLOAD);

    return makeSseResponse([
      `data: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 200 } } })}\n\n`,
      `data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: replyText } })}\n\n`,
      `data: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 80 } })}\n\n`
    ]);
  };

  const phases = [];
  const result = await runStructuredCurrencyQuery({
    prompt: '€250 + £120 in INR',
    modelId: 'claude-haiku-4-5-20251001',
    apiKey: 'ant-key',
    rates: { USD: 1, EUR: 0.92, GBP: 0.79, INR: 85.4 },
    onStatus: (s) => phases.push(s.phase),
    fetchImpl: mockFetch
  });

  assert.equal(calls, 2);
  assert.equal(result.ok, true);
  assert.equal(result.attempts, 2);
  assert.equal(result.firstTryValid, false);
  assert.equal(result.validationErrors.length, 1);
  assert.equal(result.usage.inputTokens, 400);
  assert.equal(result.usage.outputTokens, 160);
  assert.ok(phases.includes('retrying'));
  // Confirm retry prompt includes the exact validation error feedback
  assert.match(sentPrompts[1], /target_currency/);
  assert.match(sentPrompts[1], /total_in_target/);
});

test('runStructuredCurrencyQuery stops after 1 retry (max 2 attempts) when both replies fail validation', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return makeSseResponse([
      `data: ${JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Sorry, here is plain text instead of JSON.' }] } }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 }
      })}\n\n`
    ]);
  };

  const result = await runStructuredCurrencyQuery({
    prompt: 'Convert $10 to EUR',
    modelId: 'gemini-2.5-flash',
    apiKey: 'gm-key',
    rates: { USD: 1, EUR: 0.92 },
    fetchImpl: mockFetch
  });

  assert.equal(calls, 2);
  assert.equal(result.ok, false);
  assert.equal(result.attempts, 2);
  assert.equal(result.firstTryValid, false);
  assert.equal(result.validationErrors.length, 2);
  assert.match(result.error, /Invalid JSON syntax/i);
});

test('streamGemini sends thinkingLevel LOW for 3.8 Flash, MINIMAL for 3.5 Flash-Lite, and omits deprecated temperature', async () => {
  const bodies = [];
  const mockFetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return makeSseResponse([
      `data: ${JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(VALID_PAYLOAD) }] } }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 }
      })}\n\n`
    ]);
  };

  await streamGemini({
    modelId: 'gemini-3.8-flash',
    apiKey: 'k',
    systemPrompt: 'sys',
    userPrompt: 'u',
    fetchImpl: mockFetch
  });
  await streamGemini({
    modelId: 'gemini-3.5-flash-lite',
    apiKey: 'k',
    systemPrompt: 'sys',
    userPrompt: 'u',
    fetchImpl: mockFetch
  });

  assert.equal(bodies[0].generationConfig.thinkingConfig.thinkingLevel, 'LOW');
  assert.equal(bodies[0].generationConfig.temperature, undefined);
  assert.equal(bodies[1].generationConfig.thinkingConfig.thinkingLevel, 'MINIMAL');
  assert.equal(bodies[1].generationConfig.temperature, undefined);
});

test('streamGemini aborts stalled requests after timeoutMs with a clear message', async () => {
  const hangingFetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });

  await assert.rejects(
    () =>
      streamGemini({
        modelId: 'gemini-3.8-flash',
        apiKey: 'k',
        systemPrompt: 'sys',
        userPrompt: 'u',
        timeoutMs: 40,
        fetchImpl: hangingFetch
      }),
    /timed out/i
  );
});
