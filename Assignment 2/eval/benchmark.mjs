#!/usr/bin/env node
/**
 * QuickRate AI — Two-Model Baseline Benchmark Runner
 *
 * Imports the exact same streaming + schema-validation + 1-retry module used by the Chrome extension
 * (`../llm.js`) and evaluates two models across `eval/tasks.json`.
 *
 * Usage:
 *   GEMINI_API_KEY=... ANTHROPIC_API_KEY=... node eval/benchmark.mjs --write-results
 *   GEMINI_API_KEY=... node eval/benchmark.mjs --models gemini-2.5-flash,gemini-2.5-flash-lite --write-results
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runStructuredCurrencyQuery } from '../llm.js';
import { MODELS, getModelConfig } from '../models.js';
import { formatResultsMarkdownTable, gradeTaskResult, summarizeModelRun } from './grader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extRoot = path.resolve(__dirname, '..');
const tasksPath = path.join(__dirname, 'tasks.json');
const resultsJsonPath = path.join(__dirname, 'results.json');
const readmePath = path.join(extRoot, 'README.md');

function parseArgs(argv) {
  const args = {
    models: null,
    writeResults: false,
    useNativeJsonMode: true,
    delayMs: 250,
    help: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (token === '--write-results') {
      args.writeResults = true;
    } else if (token === '--no-native-schema') {
      args.useNativeJsonMode = false;
    } else if (token === '--models' && argv[i + 1]) {
      args.models = argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (token === '--delay-ms' && argv[i + 1]) {
      args.delayMs = Math.max(0, Number(argv[++i]) || 0);
    }
  }
  return args;
}

function resolveDefaultModels(env) {
  const hasGemini = Boolean(env.GEMINI_API_KEY?.trim());
  const hasAnthropic = Boolean(env.ANTHROPIC_API_KEY?.trim());

  if (hasGemini && hasAnthropic) {
    return ['gemini-2.5-flash', 'claude-haiku-4-5-20251001'];
  }
  if (hasGemini) {
    return ['gemini-2.5-flash', 'gemini-2.5-flash-lite'];
  }
  if (hasAnthropic) {
    return ['claude-haiku-4-5-20251001', 'claude-3-5-haiku-20241022'];
  }
  return [];
}

function getEnvKeyForProvider(provider, env) {
  if (provider === 'anthropic') return String(env.ANTHROPIC_API_KEY || '').trim();
  return String(env.GEMINI_API_KEY || '').trim();
}

function sleep(ms) {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

function updateReadmeTable(markdownTable, runTimestampIso) {
  if (!fs.existsSync(readmePath)) return false;
  const content = fs.readFileSync(readmePath, 'utf8');
  const startMarker = '<!-- BENCHMARK_TABLE_START -->';
  const endMarker = '<!-- BENCHMARK_TABLE_END -->';

  const startIdx = content.indexOf(startMarker);
  const endIdx = content.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return false;
  }

  const block = [
    startMarker,
    markdownTable,
    '',
    `_Last benchmarked on ${runTimestampIso.slice(0, 10)} across 10 pinned baseline tasks via \`node eval/benchmark.mjs --write-results\`._`,
    endMarker
  ].join('\n');

  const updated = content.slice(0, startIdx) + block + content.slice(endIdx + endMarker.length);
  fs.writeFileSync(readmePath, updated, 'utf8');
  return true;
}

function printHelp() {
  const knownIds = MODELS.map((m) => `  - ${m.id} (${m.label})`).join('\n');
  console.log(`QuickRate AI Two-Model Benchmark Runner

Usage:
  node eval/benchmark.mjs [options]

Options:
  --models id1,id2     Comma-separated model IDs to compare (defaults to two models matching set env keys)
  --write-results      Save eval/results.json and update the results table in README.md
  --no-native-schema   Disable Gemini native responseSchema (tests prompt-only JSON compliance)
  --delay-ms N         Delay between requests in milliseconds (default: 250)
  -h, --help           Show this help message

Environment variables:
  GEMINI_API_KEY       Google AI Studio API key (for Gemini Flash models)
  ANTHROPIC_API_KEY    Anthropic API key (for Claude Haiku models)

Supported models:
${knownIds}
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const modelIds = args.models || resolveDefaultModels(process.env);
  if (modelIds.length === 0) {
    console.error(
      'Error: Set GEMINI_API_KEY and/or ANTHROPIC_API_KEY before running the benchmark.\n' +
        'Run `node eval/benchmark.mjs --help` for examples.'
    );
    process.exitCode = 1;
    return;
  }

  const dataset = JSON.parse(fs.readFileSync(tasksPath, 'utf8'));
  const summaries = [];
  const detailedRuns = {};

  for (const rawId of modelIds) {
    const model = getModelConfig(rawId);
    const apiKey = getEnvKeyForProvider(model.provider, process.env);
    if (!apiKey) {
      const envVar = model.provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'GEMINI_API_KEY';
      console.error(`Error: ${envVar} is required to evaluate ${model.id}.`);
      process.exitCode = 1;
      return;
    }

    console.log(`\n=== Benchmarking ${model.label} (${model.id}) on ${dataset.tasks.length} tasks ===`);
    const records = [];

    for (let i = 0; i < dataset.tasks.length; i += 1) {
      const task = dataset.tasks[i];
      let result;
      try {
        result = await runStructuredCurrencyQuery({
          prompt: task.prompt,
          modelId: model.id,
          apiKey,
          rates: dataset.rates,
          defaultTargetCurrency: dataset.defaultTargetCurrency,
          useNativeJsonMode: args.useNativeJsonMode
        });
      } catch (err) {
        result = {
          ok: false,
          data: null,
          attempts: 1,
          firstTryValid: false,
          error: err?.message || 'Request failed',
          ttftMs: null,
          latencyMs: 0,
          usage: { inputTokens: 0, outputTokens: 0 },
          costUsd: 0
        };
      }

      const grade = gradeTaskResult(task, result);
      records.push({ taskId: task.id, category: task.category, result, grade });

      const statusIcon = grade.passed ? 'PASS' : 'FAIL';
      const jsonTag = result.firstTryValid
        ? 'JSON:1st'
        : result.ok
          ? 'JSON:retry'
          : 'JSON:fail';
      console.log(
        `  [${String(i + 1).padStart(2, '0')}/${dataset.tasks.length}] ${statusIcon} | ${jsonTag.padEnd(10)} | ` +
          `${String(result.latencyMs).padStart(5)}ms | ${task.id} — ${grade.reason}`
      );

      if (i < dataset.tasks.length - 1) {
        await sleep(args.delayMs);
      }
    }

    const summary = summarizeModelRun(model.id, records);
    summaries.push(summary);
    detailedRuns[model.id] = { summary, records };
  }

  const markdownTable = formatResultsMarkdownTable(summaries);
  const runTimestampIso = new Date().toISOString();

  console.log('\n=== Two-Model Benchmark Summary ===\n');
  console.log(markdownTable);
  console.log('');

  if (args.writeResults) {
    fs.writeFileSync(
      resultsJsonPath,
      JSON.stringify({ runAt: runTimestampIso, dataset: dataset.name, summaries, detailedRuns }, null, 2),
      'utf8'
    );
    const updatedReadme = updateReadmeTable(markdownTable, runTimestampIso);
    console.log(`Saved ${path.relative(extRoot, resultsJsonPath)}.`);
    if (updatedReadme) {
      console.log('Updated benchmark results table in README.md.');
    }
  }
}

main().catch((err) => {
  console.error('Benchmark failed:', err?.message || err);
  process.exitCode = 1;
});
