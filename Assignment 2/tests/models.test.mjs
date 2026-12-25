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
  assert.equal(getModelConfig(DEFAULT_MODEL_ID).id, DEFAULT_MODEL_ID);
  assert.equal(getModelConfig('claude-haiku-4-5-20251001').provider, 'anthropic');
  assert.equal(getModelConfig('unknown-model').id, MODELS[0].id);
});

test('getApiKeyForModel selects the right provider key and trims whitespace', () => {
  const settings = {
    modelId: 'gemini-2.5-flash',
    geminiApiKey: '  gm-key-123  ',
    anthropicApiKey: '  ant-key-456 '
  };
  assert.equal(getApiKeyForModel(settings, 'gemini-2.5-flash'), 'gm-key-123');
  assert.equal(getApiKeyForModel(settings, 'claude-haiku-4-5-20251001'), 'ant-key-456');
  assert.equal(getApiKeyForModel(null, 'gemini-2.5-flash'), '');
});

test('estimateCostUsd calculates token costs accurately', () => {
  // Gemini 2.5 Flash: $0.30/1M input, $2.50/1M output
  const geminiCost = estimateCostUsd('gemini-2.5-flash', 1000, 500);
  assert.ok(Math.abs(geminiCost - (0.0003 + 0.00125)) < 1e-12);

  // Claude Haiku 4.5: $1.00/1M input, $5.00/1M output
  const claudeCost = estimateCostUsd('claude-haiku-4-5-20251001', 1000, 500);
  assert.ok(Math.abs(claudeCost - (0.001 + 0.0025)) < 1e-12);
});
