# QuickRate AI — Streaming, Schema-Validated Currency Assistant (Assignment 2)

Built on top of Session 1's **QuickRate** Chrome extension (Manifest V3), **QuickRate AI** adds a natural-language currency & travel-math assistant powered by **Google Gemini Flash** and **Anthropic Claude Haiku** with **live token streaming**, **strict JSON schema validation**, **automatic 1-retry error recovery**, and a reproducible **two-model benchmark suite**.

## What Was Added in Assignment 2

- **Gemini Flash integration (with optional Claude Haiku support) (`llm.js`, `models.js`):**
  - Works 100% on the **Google AI Studio Free Tier** with a single Gemini API key (scoped to your `EAG-V4` project): **Gemini 3.8 Flash**, **Gemini 3.5 Flash-Lite**, and **Gemini 3.1 Flash-Lite** (plus optional **Claude Haiku 5.5 / 4.5** if an Anthropic key is added).
  - API keys are configured inside the extension's **Settings (⚙️)** drawer and stored locally in `chrome.storage.local` (never committed to Git).
- **Real-time SSE Streaming:**
  - Streams replies live chunk-by-chunk (`streamGenerateContent?alt=sse` for Gemini; `v1/messages` with `stream: true` for Anthropic) so the output appears immediately as it arrives, with a **Stop** button (`AbortController`) to cancel in-flight requests.
- **Strict JSON Schema Validation + Single Retry with Error Feedback (`schema.js`, `llm.js`):**
  - Every model response is required to match a strict structured JSON schema (`intent`, `target_currency`, `items[]`, `total_in_target`, `summary`, `assumptions`).
  - [`validateCurrencyResponse`](schema.js) parses raw JSON (rejecting prose/markdown fences) and validates every field, type, ISO-4217 currency code, and numeric constraint.
  - When validation fails on Attempt 1, QuickRate AI automatically retries **once**, sending back the invalid output along with the **exact validation error message**.
  - Includes a **Demo retry** checkbox in the AI Ask panel to trigger a real Attempt 1 schema error and demonstrate live retry recovery on demand.
- **One-click Converter Sync:**
  - Validated results render as a structured breakdown card with an **Apply to converter** button that populates the Session 1 converter directly.

---

## Install & Run in Chrome (Load Unpacked)

1. Open Chrome and navigate to `chrome://extensions/`.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `Assignment 2` folder.
4. Click the **QuickRate AI** toolbar icon.
5. Click the **⚙️ Settings** icon in the top-right header:
   - Choose your model (**Gemini 3.8 Flash** is selected by default).
   - Paste your free `EAG-V4` Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) and click **Save settings**.
6. Switch to the **AI Ask** tab, pick an example chip (or type your own multi-currency / bill-split question), and click **Ask AI**.

---

## Structured Output JSON Schema

Every AI reply is validated against `RESPONSE_JSON_SCHEMA` in `schema.js`:

```json
{
  "intent": "convert | split | sum | compare | unsupported",
  "target_currency": "INR",
  "items": [
    {
      "label": "Euro cash",
      "original_amount": 250,
      "original_currency": "EUR",
      "converted_amount": 23206.52,
      "rate_used": 92.8261
    }
  ],
  "total_in_target": 36178.67,
  "summary": "€250 and £120 equal ₹36,178.67 in total at current mid-market rates.",
  "assumptions": ["Calculated using live QuickRate USD cross-rates"]
}
```

---

## Two-Model Benchmark Results

The benchmark evaluates **10 fixed baseline tasks** (`eval/tasks.json`) against a pinned USD exchange rate table covering:
1. Direct conversion (`$150 USD → INR`)
2. Cross-rate with zero-decimal currency (`€45.50 → JPY`)
3. Multi-currency sum (`€250 + £120 → INR`)
4. Equal bill split (`¥18,500 ÷ 4 → USD`)
5. Multi-night hotel + 12% tax (`$189 × 5 + 12% → EUR`)
6. Regional numbering (`2.5 lakhs INR → USD`)
7. Colloquial currency slang (`3 grand bucks + 50 quid → CAD`)
8. Foreign transaction fee (`$1,299 + 3% FX fee → GBP`)
9. Currency comparison (`500 CAD vs 350 GBP in AUD`)
10. Out-of-scope guardrail (`Mumbai weather forecast` → `intent: "unsupported"`)

<!-- BENCHMARK_TABLE_START -->
| Model | Task Success | Valid-JSON Rate (1st Try / After Retry) | Avg Latency (TTFT / Total) | Cost (Total / Avg per Task) |
| :--- | :---: | :---: | :---: | :---: |
| **Gemini 3.8 Flash** (`gemini-3.8-flash`) | 10/10 (100%) | 100% / 100% | 3278ms / 3.94s | $0.0124 / $0.0012 |
| **Gemini 3.5 Flash-Lite** (`gemini-3.5-flash-lite`) | 10/10 (100%) | 100% / 100% | 559ms / 0.89s | $0.0061 / $0.0006 |

_Last benchmarked on 2026-12-26 across 10 pinned baseline tasks via `node eval/benchmark.mjs --write-results`._
<!-- BENCHMARK_TABLE_END -->

**Key Takeaways (full per-task logs in [`eval/results.json`](eval/results.json)):**
- **Structured JSON reliability:** Both models hit **100% valid JSON on the 1st try** using native `responseSchema` + strict client-side validation in `schema.js`.
- **Speed & cost:** **Gemini 3.5 Flash-Lite** (`thinkingLevel: MINIMAL`) is **~4.4× faster** (`0.89s` vs `3.94s` avg total; `559ms` vs `3278ms` TTFT) and **~2× cheaper** (`$0.0006` vs `$0.0012` per task at paid-tier list rates).
- **Arithmetic precision:** **Gemini 3.8 Flash** (`thinkingLevel: LOW`) matched exact ground truth to the cent on every calculation, while **Gemini 3.5 Flash-Lite** stayed within tolerance (`≤ 0.5%`) with minor intermediate-rounding drift on 3 multi-step cross-rate tasks (`t02`, `t03`, `t09`).

### Run the Benchmark Yourself

`eval/benchmark.mjs` imports the **exact same `llm.js` streaming + validation + retry code** used in the Chrome extension:

```bash
cd "Assignment 2"

# Compare Gemini 3.8 Flash vs Gemini 3.5 Flash-Lite (free tier, single Gemini key)
GEMINI_API_KEY="your-gemini-key" \
  node eval/benchmark.mjs --write-results

# Optional: compare Gemini 3.8 Flash vs Claude Haiku 5.5 if you also have an Anthropic key
GEMINI_API_KEY="your-gemini-key" ANTHROPIC_API_KEY="your-anthropic-key" \
  node eval/benchmark.mjs --write-results
```

---

## Demo Video

- **YouTube Link:** _Add your unlisted/public YouTube link here after recording_

### Suggested 2-Minute Recording Flow
1. **Session 1 Converter (15s):** Open QuickRate AI and show live conversion + swap still working.
2. **Live Streaming + Structured JSON (40s):** Switch to **AI Ask**, click `€250 + £120 → INR` (or type a custom query), click **Ask AI**, show tokens streaming live in the dark stream box, then show the validated structured card (`Valid JSON · 1st try`), latency/cost pill, **Show JSON** toggle, and **Apply to converter**.
3. **Validation Failure → Automatic 1-Retry (35s):** Check **Demo retry**, run `Split ¥18,500 ÷ 4`, and point out the amber banner showing the exact validation error message sent to the model on retry followed by `Valid JSON · Retried once`.
4. **Two-Model Results Table (20s):** Show the populated benchmark table in this `README.md` comparing success rate, valid-JSON rate, latency, and cost across both models.

---

## Project Structure

- `manifest.json` — Manifest V3 config (`v2.0.0`) with exchange-rate, Gemini, and Anthropic host permissions.
- `popup.html` / `popup.css` / `popup.js` — Converter + AI Ask tabs, live streaming display, structured card, and local API-key Settings drawer.
- `models.js` — Supported Gemini Flash & Claude Haiku model definitions and USD cost estimator.
- `schema.js` — Structured JSON schema, strict validator, and live-rate prompt / retry prompt builders.
- `llm.js` — SSE streaming adapters for Gemini and Anthropic plus `runStructuredCurrencyQuery` (1-retry orchestrator).
- `rates.js` — Currency metadata, cross-rate math, formatting, caching, and live rate failover.
- `eval/tasks.json` / `eval/grader.js` / `eval/benchmark.mjs` — 10-task baseline benchmark dataset, accuracy grader, and two-model CLI runner.
- `tests/` — Automated Node.js unit tests (`rates.test.mjs`, `models.test.mjs`, `llm.test.mjs`, `eval.test.mjs`).

## Run Automated Tests

```bash
cd "Assignment 2"
node --test tests/*.test.mjs
```
