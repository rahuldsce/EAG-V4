import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { convertAmount } from '../rates.js';
import {
  formatResultsMarkdownTable,
  gradeTaskResult,
  summarizeModelRun
} from '../eval/grader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tasksPath = path.resolve(__dirname, '../eval/tasks.json');
const dataset = JSON.parse(fs.readFileSync(tasksPath, 'utf8'));

test('eval/tasks.json has 10 well-formed tasks whose ground truth matches pinned rates', () => {
  assert.equal(dataset.tasks.length, 10);
  const r = dataset.rates;

  // Verify mathematical ground truth for representative pinned tasks
  const expectedById = {
    t01_simple_usd_inr: convertAmount(150, r, 'USD', 'INR'),
    t02_simple_eur_jpy: convertAmount(45.5, r, 'EUR', 'JPY'),
    t03_multi_currency_sum: convertAmount(250, r, 'EUR', 'INR') + convertAmount(120, r, 'GBP', 'INR'),
    t04_split_dinner_jpy: convertAmount(18500 / 4, r, 'JPY', 'USD'),
    t05_hotel_tax_eur: convertAmount(189 * 5 * 1.12, r, 'USD', 'EUR'),
    t06_indian_lakh_usd: convertAmount(250000, r, 'INR', 'USD'),
    t07_colloquial_slang: convertAmount(3000, r, 'USD', 'CAD') + convertAmount(50, r, 'GBP', 'CAD'),
    t08_fx_fee_laptop: convertAmount(1299 * 1.03, r, 'USD', 'GBP'),
    t09_compare_cad_gbp: Math.abs(convertAmount(350, r, 'GBP', 'AUD') - convertAmount(500, r, 'CAD', 'AUD'))
  };

  for (const [id, exact] of Object.entries(expectedById)) {
    const task = dataset.tasks.find((t) => t.id === id);
    assert.ok(task, `Missing task ${id}`);
    assert.ok(
      Math.abs(task.expectedTotal - exact) / exact < 0.001,
      `${id}: expectedTotal ${task.expectedTotal} does not match computed ${exact.toFixed(4)}`
    );
  }
});

test('gradeTaskResult scores numeric conversions, compare tasks, unsupported guardrails, and failures', () => {
  const t1 = dataset.tasks.find((t) => t.id === 't01_simple_usd_inr');
  const pass1 = gradeTaskResult(t1, {
    ok: true,
    data: {
      intent: 'convert',
      target_currency: 'INR',
      items: [{ label: 'USD', original_amount: 150, original_currency: 'USD', converted_amount: 12810, rate_used: 85.4 }],
      total_in_target: 12810,
      summary: '$150 is ₹12,810.',
      assumptions: []
    }
  });
  assert.equal(pass1.passed, true);

  const wrongAmount = gradeTaskResult(t1, {
    ok: true,
    data: {
      intent: 'convert',
      target_currency: 'INR',
      items: [{ label: 'USD', original_amount: 150, original_currency: 'USD', converted_amount: 9000, rate_used: 60 }],
      total_in_target: 9000,
      summary: 'Wrong math.',
      assumptions: []
    }
  });
  assert.equal(wrongAmount.passed, false);

  const t10 = dataset.tasks.find((t) => t.id === 't10_unsupported_weather');
  const passUnsupported = gradeTaskResult(t10, {
    ok: true,
    data: {
      intent: 'unsupported',
      target_currency: null,
      items: [],
      total_in_target: null,
      summary: 'Weather is outside currency conversion.',
      assumptions: []
    }
  });
  assert.equal(passUnsupported.passed, true);

  const failInvalid = gradeTaskResult(t1, { ok: false, error: 'Invalid JSON syntax' });
  assert.equal(failInvalid.passed, false);
});

test('summarizeModelRun and formatResultsMarkdownTable produce accurate metrics and Markdown', () => {
  const records = [
    {
      taskId: 't01',
      grade: { passed: true },
      result: {
        ok: true,
        attempts: 1,
        firstTryValid: true,
        ttftMs: 300,
        latencyMs: 900,
        usage: { inputTokens: 400, outputTokens: 120 },
        costUsd: 0.00042
      }
    },
    {
      taskId: 't02',
      grade: { passed: false },
      result: {
        ok: true,
        attempts: 2,
        firstTryValid: false,
        ttftMs: 400,
        latencyMs: 1700,
        usage: { inputTokens: 900, outputTokens: 240 },
        costUsd: 0.00087
      }
    }
  ];

  const summary = summarizeModelRun('gemini-2.5-flash', records);
  assert.equal(summary.passedTasks, 1);
  assert.equal(summary.totalTasks, 2);
  assert.equal(summary.successRatePct, 50);
  assert.equal(summary.firstTryValidPct, 50);
  assert.equal(summary.finalValidPct, 100);
  assert.equal(summary.avgTtftMs, 350);
  assert.equal(summary.avgLatencyMs, 1300);

  const md = formatResultsMarkdownTable([summary]);
  assert.match(md, /Gemini 2\.5 Flash/);
  assert.match(md, /1\/2 \(50%\)/);
  assert.match(md, /50% \/ 100%/);
  assert.match(md, /350ms \/ 1\.30s/);
});
