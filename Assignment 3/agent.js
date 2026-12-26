/**
 * PriceScout Agent — Step 3B: The Multi-Turn Autonomous Agent Loop.
 *
 * How this loop works (carries ALL prior interaction on every LLM call):
 *   contents = [ User Request ]
 *   Loop (Turn 1 .. maxTurns):
 *     1. Send ENTIRE `contents` history + 4 tool schemas to Gemini
 *     2. Append Gemini's response (reasoning text + tool calls) to `contents`
 *     3. If Gemini made NO tool calls -> we have our Final Answer! Stop loop.
 *     4. Execute each tool call via `executeTool(name, args, context)`
 *     5. Append the tool results (`functionResponse`) to `contents`
 *     6. Next turn sends the FULL updated `contents` back to Gemini!
 */

import { estimateCostUsd } from './models.js';
import { getCountryConfig, getStoreById } from './stores.js';
import { TOOL_DECLARATIONS, executeTool } from './tools.js';
import { callGeminiAgentTurn, runGroundedWebSearch } from './gemini.js';
import {
  buildFinalSchemaInstructions,
  buildSchemaRetryMessage,
  validateFinalAgentResponse
} from './schema.js';

export const DEFAULT_MAX_TURNS = 10;

export function buildAgentSystemPrompt({ countryCode, selectedStores, currentStore, enableSearchFallback }) {
  const country = getCountryConfig(countryCode);
  const storeList = selectedStores.map((s) => `${s.name} (store_id: "${s.id}")`).join(', ');

  return [
    'You are PriceScout Agent, a step-by-step autonomous e-commerce price comparison agent.',
    `Active country: ${country.name} (${country.code}), currency: ${country.currency} (${country.symbol}).`,
    currentStore
      ? `Current store open in browser: ${currentStore.name} (store_id: "${currentStore.id}").`
      : 'Current store open in browser: none (manual search or non-store tab).',
    `Target competitor stores selected by the user: ${storeList}.`,
    `Hybrid Google Search fallback enabled: ${enableSearchFallback ? 'YES' : 'NO'}.`,
    '',
    'Follow this simple, transparent multi-step workflow:',
    '1. ALWAYS explain your current thinking in 1-2 short sentences BEFORE calling any tool so the user can follow your reasoning chain.',
    '2. If the user did not supply a manual product name, call `get_active_product` FIRST to inspect the open Chrome tab.',
    '3. Clean the product title into a crisp 3-8 word query (Brand + Model + key variant like storage/RAM/size; strip marketing fluff).',
    '4. Call `search_ecommerce_store` for each target store selected by the user (skip the current store).',
    '   - Inspect the returned candidate list carefully! Reject accessories (cases, covers, chargers, screen guards) and wrong models.',
    '   - If a store returns 0 results, retry ONCE with a shorter query (e.g. drop color) or use `fallback_web_search`.',
    '   - If a store is blocked or times out and fallback is enabled, call `fallback_web_search`.',
    '5. After checking all selected stores, call `compare_and_rank_prices` ONCE with the baseline product and every checked store offer so savings and ranking are calculated accurately.',
    '6. After receiving the ranked result from `compare_and_rank_prices`, return your Final Answer (NO more tool calls) strictly matching the JSON schema below.',
    '',
    buildFinalSchemaInstructions()
  ].join('\n');
}

export function buildInitialUserPrompt({ countryCode, selectedStores, currentStore, manualQuery }) {
  const country = getCountryConfig(countryCode);
  const targetNames = selectedStores.map((s) => `${s.name} (${s.id})`).join(', ');

  if (manualQuery && manualQuery.trim()) {
    return (
      `Find and compare live ${country.name} (${country.currency}) prices for: "${manualQuery.trim()}". ` +
      `Check these user-selected stores: ${targetNames}. ` +
      'Since I gave you the product name directly, skip get_active_product and start searching the selected stores.'
    );
  }

  return (
    `Compare live ${country.name} (${country.currency}) prices for the product I am currently viewing` +
    (currentStore ? ` on ${currentStore.name}` : '') +
    `. Check these user-selected competitor stores: ${targetNames}. ` +
    'Start by inspecting my active tab with get_active_product.'
  );
}

/**
 * Runs the full multi-turn PriceScout Agent loop.
 */
export async function runPriceScoutAgent({
  modelId,
  apiKey,
  countryCode = 'IN',
  selectedStoreIds = [],
  currentStoreId = null,
  manualQuery = '',
  enableSearchFallback = true,
  maxTurns = DEFAULT_MAX_TURNS,
  adapters = {},
  onEvent = () => {},
  signal,
  fetchImpl = globalThis.fetch
}) {
  const startedAt = Date.now();

  const currentStore = currentStoreId ? getStoreById(currentStoreId) : null;
  const selectedStores = selectedStoreIds
    .map((id) => getStoreById(id))
    .filter((s) => s && s.country === countryCode && s.id !== currentStoreId);

  if (selectedStores.length === 0) {
    throw new Error('Select at least one other store to compare prices against.');
  }

  const systemPrompt = buildAgentSystemPrompt({
    countryCode,
    selectedStores,
    currentStore,
    enableSearchFallback
  });
  const initialUserPrompt = buildInitialUserPrompt({
    countryCode,
    selectedStores,
    currentStore,
    manualQuery
  });

  // ── Full conversation history carried across EVERY LLM turn ──
  const contents = [
    {
      role: 'user',
      parts: [{ text: initialUserPrompt }]
    }
  ];

  // Shared mutable state collected during tool execution
  let detectedProduct = null;
  let comparison = null;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  const trace = [];

  const toolContext = {
    countryCode,
    allowedStoreIds: selectedStores.map((s) => s.id),
    enableSearchFallback,
    activeProductUrl: '',
    activeProductImage: '',
    getActiveProduct: async () => {
      const product =
        typeof adapters.getActiveProduct === 'function'
          ? await adapters.getActiveProduct()
          : null;
      if (product && product.detected) {
        detectedProduct = product;
        toolContext.activeProductUrl = product.url || '';
        toolContext.activeProductImage = product.image || '';
      }
      return product;
    },
    searchStoreTab: adapters.searchStoreTab,
    runWebFallback:
      adapters.runWebFallback ||
      (async (store, productQuery, cCode) => {
        const res = await runGroundedWebSearch({
          modelId,
          apiKey,
          store,
          productQuery,
          countryCode: cCode,
          signal,
          fetchImpl
        });
        totalInputTokens += res.usage?.inputTokens || 0;
        totalOutputTokens += res.usage?.outputTokens || 0;
        return res;
      }),
    onComparisonComputed: (summary) => {
      comparison = summary;
    }
  };

  let finalAnswer = '';
  let finalStructured = null;
  let schemaStatus = null;
  let schemaRetried = false;
  let stoppedReason = 'completed';

  for (let turn = 1; turn <= maxTurns; turn += 1) {
    if (signal?.aborted) {
      stoppedReason = 'aborted';
      break;
    }

    const historyMessageCount = contents.length;
    onEvent({
      type: 'turn_start',
      turn,
      historyMessageCount
    });

    const llmReply = await callGeminiAgentTurn({
      modelId,
      apiKey,
      systemPrompt,
      contents,
      toolDeclarations: TOOL_DECLARATIONS,
      signal,
      fetchImpl
    });

    totalInputTokens += llmReply.usage.inputTokens;
    totalOutputTokens += llmReply.usage.outputTokens;

    // Carry the model's exact response (thoughts + tool calls) forward in history
    contents.push(llmReply.modelContent);

    const turnRecord = {
      turn,
      historyMessageCount,
      reasoning: llmReply.reasoningText,
      toolCalls: [],
      isFinal: false,
      schemaValidation: null,
      latencyMs: llmReply.latencyMs,
      usage: llmReply.usage
    };

    // No tool calls means the LLM produced its Final Answer -> validate against schema.js!
    if (llmReply.toolCalls.length === 0) {
      const check = validateFinalAgentResponse(llmReply.reasoningText);
      if (check.valid) {
        finalStructured = check.data;
        finalAnswer = check.data.recommendation;
        schemaStatus = { valid: true, retried: schemaRetried, error: '' };
        turnRecord.isFinal = true;
        turnRecord.schemaValidation = { valid: true, retried: schemaRetried };
        trace.push(turnRecord);
        onEvent({ type: 'turn_complete', turnRecord });
        break;
      }

      // First schema failure -> send exact error feedback into history for 1 self-correction turn
      if (!schemaRetried && turn < maxTurns) {
        schemaRetried = true;
        turnRecord.schemaValidation = { valid: false, error: check.error, retrying: true };
        trace.push(turnRecord);
        onEvent({ type: 'turn_complete', turnRecord });
        contents.push({
          role: 'user',
          parts: [{ text: buildSchemaRetryMessage(check.error) }]
        });
        continue;
      }

      // Still invalid after retry -> finish gracefully and expose validation error
      finalAnswer = llmReply.reasoningText || 'Price comparison complete.';
      schemaStatus = { valid: false, retried: schemaRetried, error: check.error };
      turnRecord.isFinal = true;
      turnRecord.schemaValidation = { valid: false, error: check.error };
      trace.push(turnRecord);
      onEvent({ type: 'turn_complete', turnRecord });
      break;
    }

    // Execute every tool requested in this turn and collect their functionResponse parts
    const functionResponseParts = [];
    for (const call of llmReply.toolCalls) {
      if (signal?.aborted) {
        stoppedReason = 'aborted';
        break;
      }

      onEvent({
        type: 'tool_start',
        turn,
        toolName: call.name,
        args: call.args
      });

      const toolStartedAt = Date.now();
      const toolResult = await executeTool(call.name, call.args, toolContext);
      const toolDurationMs = Date.now() - toolStartedAt;

      const callRecord = {
        name: call.name,
        args: call.args,
        result: toolResult,
        ok: toolResult?.ok !== false,
        durationMs: toolDurationMs
      };
      turnRecord.toolCalls.push(callRecord);

      onEvent({
        type: 'tool_result',
        turn,
        callRecord
      });

      functionResponseParts.push({
        functionResponse: {
          name: call.name,
          response: toolResult
        }
      });
    }

    if (stoppedReason === 'aborted') {
      trace.push(turnRecord);
      break;
    }

    // Append ALL tool results from this turn to `contents` so the NEXT LLM turn sees them!
    contents.push({
      role: 'user',
      parts: functionResponseParts
    });

    trace.push(turnRecord);
    onEvent({ type: 'turn_complete', turnRecord });

    if (turn === maxTurns) {
      stoppedReason = 'max_turns';
      finalAnswer =
        'Reached the maximum number of agent steps. Showing the prices collected so far.';
    }
  }

  const totalDurationMs = Date.now() - startedAt;
  const result = {
    status: stoppedReason,
    countryCode,
    modelId,
    detectedProduct,
    comparison,
    finalAnswer,
    finalStructured,
    schemaStatus,
    trace,
    historyLength: contents.length,
    metrics: {
      turns: trace.length,
      toolCallCount: trace.reduce((sum, t) => sum + t.toolCalls.length, 0),
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      estimatedCostUsd: estimateCostUsd(modelId, totalInputTokens, totalOutputTokens),
      totalDurationMs
    }
  };

  onEvent({ type: 'complete', result });
  return result;
}
