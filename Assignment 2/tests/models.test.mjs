import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_MODEL_ID,
  MODELS,
  estimateCostUsd,
  getApiKeyForModel,
  getModelConfig
} from '../models.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extRoot = path.resolve(__dirname, '..');

test('Assignment 2 manifest includes Gemini and Anthropic host permissions', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(extRoot, 'manifest.json'), 'utf8'));
  assert.equal(manifest.version, '2.0.0');
  assert.ok(manifest.host_permissions.includes('https://generativelanguage.googleapis.com/*'));
  assert.ok(manifest.host_permissions.includes('https://api.anthropic.com/*'));
});

test('getModelConfig resolves known models and falls back to default', () => {
  assert.equal(DEFAULT_MODEL_ID, 'gemini-3.8-flash');
  assert.equal(getModelConfig(DEFAULT_MODEL_ID).id, 'gemini-3.8-flash');
  assert.equal(getModelConfig('gemini-3.5-flash-lite').provider, 'gemini');
  assert.equal(getModelConfig('claude-haiku-5-5').provider, 'anthropic');
  assert.equal(getModelConfig('unknown-model').id, MODELS[0].id);
});

test('getApiKeyForModel selects the right provider key and trims whitespace', () => {
  const settings = {
    modelId: 'gemini-3.8-flash',
    geminiApiKey: '  gm-key-123  ',
    anthropicApiKey: '  ant-key-456 '
  };
  assert.equal(getApiKeyForModel(settings, 'gemini-3.8-flash'), 'gm-key-123');
  assert.equal(getApiKeyForModel(settings, 'claude-haiku-5-5'), 'ant-key-456');
  assert.equal(getApiKeyForModel(null, 'gemini-3.8-flash'), '');
});

test('estimateCostUsd calculates token costs accurately', () => {
  // Gemini 3.8 Flash: $0.75/1M input, $3.75/1M output
  const flashCost = estimateCostUsd('gemini-3.8-flash', 1000, 500);
  assert.ok(Math.abs(flashCost - (0.00075 + 0.001875)) < 1e-12);

  // Gemini 3.5 Flash-Lite: $0.30/1M input, $2.50/1M output
  const liteCost = estimateCostUsd('gemini-3.5-flash-lite', 1000, 500);
  assert.ok(Math.abs(liteCost - (0.0003 + 0.00125)) < 1e-12);
});
