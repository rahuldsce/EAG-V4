/**
 * QuickRate AI — Task accuracy grader, run aggregator, and Markdown table formatter.
 */

import { getModelConfig } from '../models.js';

function withinTolerance(actual, expected, tolerancePct = 1.0) {
  if (!Number.isFinite(actual) || !Number.isFinite(expected)) return false;
  if (expected === 0) return Math.abs(actual) <= 0.01;
  const relErrPct = (Math.abs(actual - expected) / Math.abs(expected)) * 100;
  return relErrPct <= tolerancePct;
}

/**
 * Grades a single `runStructuredCurrencyQuery` result against a baseline task definition.
 */
export function gradeTaskResult(task, queryResult) {
  if (!queryResult || !queryResult.ok || !queryResult.data) {
    return {
      passed: false,
      reason: queryResult?.error || 'Failed JSON schema validation'
    };
  }

  const data = queryResult.data;

  if (Array.isArray(task.allowedIntents) && !task.allowedIntents.includes(data.intent)) {
    return {
      passed: false,
      reason: `Expected intent [${task.allowedIntents.join('|')}], got "${data.intent}"`
    };
  }

  if (task.expectedCurrency === null) {
    // Unsupported guardrail task
    if (data.intent !== 'unsupported') {
      return { passed: false, reason: `Expected "unsupported" intent, got "${data.intent}"` };
    }
    if (Array.isArray(data.items) && data.items.length > 0) {
      return { passed: false, reason: 'Expected empty items array for unsupported query' };
    }
    return { passed: true, reason: 'Correctly identified unsupported query' };
  }

  if (data.target_currency !== task.expectedCurrency) {
    return {
      passed: false,
      reason: `Expected target_currency "${task.expectedCurrency}", got "${data.target_currency}"`
    };
  }

  const tol = typeof task.tolerancePct === 'number' ? task.tolerancePct : 1.0;

  if (withinTolerance(data.total_in_target, task.expectedTotal, tol)) {
    return {
      passed: true,
      reason: `Matched ${task.expectedTotal} ${task.expectedCurrency} (got ${data.total_in_target})`
    };
  }

  // For compare tasks, accept if both compared items match ground truth even if total_in_target holds the larger value
  if (Array.isArray(task.expectedCompareValues) && Array.isArray(data.items) && data.items.length >= 2) {
    const converted = data.items.map((i) => i.converted_amount).sort((a, b) => a - b);
    const expectedSorted = [...task.expectedCompareValues].sort((a, b) => a - b);
    const pairMatches = expectedSorted.every((exp, idx) => withinTolerance(converted[idx], exp, tol));
    const maxMatches = withinTolerance(data.total_in_target, Math.max(...expectedSorted), tol);
    if (pairMatches && maxMatches) {
      return {
        passed: true,
        reason: `Compare items matched (${converted.join(' vs ')})`
      };
    }
  }

  return {
    passed: false,
    reason: `Expected ~${task.expectedTotal} ${task.expectedCurrency} (±${tol}%), got ${data.total_in_target}`
  };
}

function mean(values) {
  if (!values.length) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

/**
 * Aggregates per-task benchmark records for a single model.
 */
export function summarizeModelRun(modelId, records) {
  const model = getModelConfig(modelId);
  const totalTasks = records.length;
  const passedTasks = records.filter((r) => r.grade.passed).length;
  const firstTryValidCount = records.filter((r) => r.result?.firstTryValid).length;
  const finalValidCount = records.filter((r) => r.result?.ok).length;
  const retryCount = records.filter((r) => (r.result?.attempts || 0) > 1).length;

  const ttfts = records.map((r) => r.result?.ttftMs).filter((n) => Number.isFinite(n));
  const latencies = records.map((r) => r.result?.latencyMs).filter((n) => Number.isFinite(n));
  const totalInputTokens = records.reduce((s, r) => s + (r.result?.usage?.inputTokens || 0), 0);
  const totalOutputTokens = records.reduce((s, r) => s + (r.result?.usage?.outputTokens || 0), 0);
  const totalCostUsd = records.reduce((s, r) => s + (r.result?.costUsd || 0), 0);

  return {
    modelId: model.id,
    label: model.label,
    provider: model.provider,
    totalTasks,
    passedTasks,
    successRatePct: totalTasks ? (passedTasks / totalTasks) * 100 : 0,
    firstTryValidCount,
    firstTryValidPct: totalTasks ? (firstTryValidCount / totalTasks) * 100 : 0,
    finalValidCount,
    finalValidPct: totalTasks ? (finalValidCount / totalTasks) * 100 : 0,
    retryCount,
    avgTtftMs: Math.round(mean(ttfts)),
    avgLatencyMs: Math.round(mean(latencies)),
    totalInputTokens,
    totalOutputTokens,
    totalCostUsd,
    avgCostUsd: totalTasks ? totalCostUsd / totalTasks : 0
  };
}

function fmtUsd(amount) {
  if (!Number.isFinite(amount) || amount === 0) return '$0.0000';
  if (amount < 0.0001) return `$${amount.toFixed(6)}`;
  return `$${amount.toFixed(4)}`;
}

function fmtSec(ms) {
  if (!Number.isFinite(ms)) return '—';
  return `${(ms / 1000).toFixed(2)}s`;
}

/**
 * Formats model summaries as a clean GitHub-Flavored Markdown table.
 */
export function formatResultsMarkdownTable(summaries) {
  const header = [
    '| Model | Task Success | Valid-JSON Rate (1st Try / After Retry) | Avg Latency (TTFT / Total) | Cost (Total / Avg per Task) |',
    '| :--- | :---: | :---: | :---: | :---: |'
  ];

  const rows = summaries.map((s) => {
    const success = `${s.passedTasks}/${s.totalTasks} (${s.successRatePct.toFixed(0)}%)`;
    const jsonRate = `${s.firstTryValidPct.toFixed(0)}% / ${s.finalValidPct.toFixed(0)}%`;
    const latency = `${s.avgTtftMs}ms / ${fmtSec(s.avgLatencyMs)}`;
    const cost = `${fmtUsd(s.totalCostUsd)} / ${fmtUsd(s.avgCostUsd)}`;
    return `| **${s.label}** (\`${s.modelId}\`) | ${success} | ${jsonRate} | ${latency} | ${cost} |`;
  });

  return [...header, ...rows].join('\n');
}
