/**
 * QuickRate AI — Supported LLM model definitions, storage keys, and cost estimation.
 * Prices are in USD per 1,000,000 tokens (standard paid-tier list rates, used to estimate
 * equivalent API cost even when running on the Google AI Studio free tier).
 */

export const STORAGE_KEY_AI_SETTINGS = 'quickrate_ai_settings_v1';

export const MODELS = [
  {
    id: 'gemini-3.8-flash',
    provider: 'gemini',
    label: 'Gemini 3.8 Flash',
    providerLabel: 'Google Gemini · Free Tier',
    inputPricePer1M: 0.75,
    outputPricePer1M: 3.75
  },
  {
    id: 'gemini-3.5-flash-lite',
    provider: 'gemini',
    label: 'Gemini 3.5 Flash-Lite',
    providerLabel: 'Google Gemini · Free Tier',
    inputPricePer1M: 0.30,
    outputPricePer1M: 2.50
  },
  {
    id: 'gemini-3.1-flash-lite',
    provider: 'gemini',
    label: 'Gemini 3.1 Flash-Lite',
    providerLabel: 'Google Gemini · Free Tier',
    inputPricePer1M: 0.25,
    outputPricePer1M: 1.50
  },
  {
    id: 'gemini-2.5-flash',
    provider: 'gemini',
    label: 'Gemini 2.5 Flash',
    providerLabel: 'Google Gemini · Legacy',
    inputPricePer1M: 0.30,
    outputPricePer1M: 2.50
  },
  {
    id: 'claude-haiku-5-5',
    provider: 'anthropic',
    label: 'Claude Haiku 5.5',
    providerLabel: 'Anthropic (Optional)',
    inputPricePer1M: 0.10,
    outputPricePer1M: 0.50
  },
  {
    id: 'claude-haiku-4-5-20251001',
    provider: 'anthropic',
    label: 'Claude Haiku 4.5',
    providerLabel: 'Anthropic (Optional)',
    inputPricePer1M: 1.00,
    outputPricePer1M: 5.00
  }
];

export const DEFAULT_MODEL_ID = 'gemini-3.8-flash';

export const DEFAULT_AI_SETTINGS = {
  modelId: DEFAULT_MODEL_ID,
  geminiApiKey: '',
  anthropicApiKey: ''
};

export function getModelConfig(modelId) {
  return MODELS.find((m) => m.id === modelId) || MODELS[0];
}

export function getApiKeyForModel(settings, modelId) {
  const model = getModelConfig(modelId || settings?.modelId);
  if (!settings || typeof settings !== 'object') return '';
  if (model.provider === 'anthropic') {
    return String(settings.anthropicApiKey || '').trim();
  }
  return String(settings.geminiApiKey || '').trim();
}

export function estimateCostUsd(modelId, inputTokens = 0, outputTokens = 0) {
  const model = getModelConfig(modelId);
  const inTok = Number.isFinite(inputTokens) && inputTokens > 0 ? inputTokens : 0;
  const outTok = Number.isFinite(outputTokens) && outputTokens > 0 ? outputTokens : 0;
  return (inTok * model.inputPricePer1M + outTok * model.outputPricePer1M) / 1_000_000;
}
