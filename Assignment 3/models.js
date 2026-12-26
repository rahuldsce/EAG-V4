/**
 * PriceScout Agent — LLM model configuration, storage keys, and cost helpers.
 */

export const STORAGE_KEY_SETTINGS = 'pricescout_settings_v1';
export const STORAGE_KEY_STORE_PREFS = 'pricescout_store_prefs_v1';
export const STORAGE_KEY_ACTIVE_RUN = 'pricescout_active_run_v1';
export const STORAGE_KEY_CACHE = 'pricescout_cache_v1';

export const MODELS = [
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    providerLabel: 'Google Gemini · Free Tier',
    inputPricePer1M: 0.75,
    outputPricePer1M: 3.75
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    providerLabel: 'Google Gemini · Free Tier',
    inputPricePer1M: 0.30,
    outputPricePer1M: 2.50
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash-Lite',
    providerLabel: 'Google Gemini · Free Tier',
    inputPricePer1M: 0.25,
    outputPricePer1M: 1.50
  },
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    providerLabel: 'Google Gemini · Legacy',
    inputPricePer1M: 0.30,
    outputPricePer1M: 2.50
  }
];

export const DEFAULT_MODEL_ID = 'gemini-3.8-flash';

export const DEFAULT_SETTINGS = {
  modelId: DEFAULT_MODEL_ID,
  geminiApiKey: '',
  enableSearchFallback: true,
  maxParallelTabs: 3
};

export function getModelConfig(modelId) {
  return MODELS.find((m) => m.id === modelId) || MODELS[0];
}

export function estimateCostUsd(modelId, inputTokens = 0, outputTokens = 0) {
  const model = getModelConfig(modelId);
  const inTok = Number.isFinite(inputTokens) && inputTokens > 0 ? inputTokens : 0;
  const outTok = Number.isFinite(outputTokens) && outputTokens > 0 ? outputTokens : 0;
  return (inTok * model.inputPricePer1M + outTok * model.outputPricePer1M) / 1_000_000;
}
