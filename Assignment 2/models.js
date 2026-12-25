/**
 * QuickRate AI — Supported LLM model definitions, storage keys, and cost estimation.
 * Prices are in USD per 1,000,000 tokens (published standard API list rates).
 */

export const STORAGE_KEY_AI_SETTINGS = 'quickrate_ai_settings_v1';

export const MODELS = [
  {
    id: 'gemini-2.5-flash',
    provider: 'gemini',
    label: 'Gemini 2.5 Flash',
    providerLabel: 'Google Gemini',
    inputPricePer1M: 0.30,
    outputPricePer1M: 2.50
  },
  {
    id: 'gemini-2.5-flash-lite',
    provider: 'gemini',
    label: 'Gemini 2.5 Flash-Lite',
    providerLabel: 'Google Gemini',
    inputPricePer1M: 0.10,
    outputPricePer1M: 0.40
  },
  {
    id: 'claude-haiku-4-5-20251001',
    provider: 'anthropic',
    label: 'Claude Haiku 4.5',
    providerLabel: 'Anthropic',
    inputPricePer1M: 1.00,
    outputPricePer1M: 5.00
  },
  {
    id: 'claude-3-5-haiku-20241022',
    provider: 'anthropic',
    label: 'Claude 3.5 Haiku',
    providerLabel: 'Anthropic',
    inputPricePer1M: 0.80,
    outputPricePer1M: 4.00
  }
];

export const DEFAULT_MODEL_ID = 'gemini-2.5-flash';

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
