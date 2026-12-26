# PriceScout Agent — Multi-Turn Agentic AI E-Commerce Price Comparison (Assignment 3)

**PriceScout Agent** is a Manifest V3 Chrome extension built for a real-world task that a **standalone LLM cannot perform without an Agent**:

> Open any product on Amazon.in, Flipkart, Tata CLiQ, Croma, Reliance Digital (India `₹`) — or Amazon.com, Walmart, Best Buy, Target, eBay (US `$`) — pick which competing stores you want to check, and watch a **multi-turn tool-calling Gemini agent** inspect your active tab, search live competing stores, filter out accessories/wrong variants, fall back to Google Search grounding if a store blocks scraping, compute exact savings, and return a `schema.js`-verified recommendation.

---

## Why an LLM Alone Cannot Do This

1. **No live eyes on your active Chrome tab** — A standalone LLM cannot see what product, storage/color variant, or live price you're currently browsing (`get_active_product`).
2. **No live access to competing store prices** — Prices change hourly across Amazon.in, Flipkart, Tata CLiQ, Croma, Walmart, Best Buy, etc. (`search_ecommerce_store` + `fallback_web_search`).
3. **Cross-store matching is non-trivial** — Search pages mix accessories (₹299 phone cases), refurbished listings, and wrong capacities (256GB vs 128GB). The agent reasons over candidate listings, rejects decoys, and refines queries if a search misses.
4. **Deterministic savings math & strict output contract** — Exact savings and accessory sanity checks run in code (`compare_and_rank_prices`), and the final response is strictly validated against [`FINAL_RESPONSE_SCHEMA`](schema.js) with automatic 1-turn self-correction.

---

## Multi-Turn Agent Architecture

Inside [`runPriceScoutAgent`](agent.js), a single growing `contents` conversation array carries **all prior turns** on every LLM call:

```text
Turn 1: contents = [ User Prompt ]                                       (1 message)
        → LLM Thought + Tool Call: get_active_product()
        → Tool Result appended to contents

Turn 2: contents = [ User, Model₁, ToolResult₁ ]                         (3 messages)
        → LLM Thought + Tool Call: search_ecommerce_store("flipkart", ...)
        → Tool Result appended to contents

Turn 3: contents = [ User, Model₁, ToolResult₁, Model₂, ToolResult₂ ]    (5 messages)
        → LLM Thought + Tool Call: search_ecommerce_store("tatacliq", ...)
          (if blocked/empty → automatically calls fallback_web_search)
        → Tool Result appended to contents

Turn 4: contents = [ ...all prior turns... ]                             (7 messages)
        → LLM Thought + Tool Call: compare_and_rank_prices(...)
        → Deterministic ranking + savings appended to contents

Turn 5: contents = [ ...all prior turns... ]                             (9 messages)
        → Final Answer (strictly validated by schema.js; 1 auto-retry on mismatch)
```

---

## 4 Custom Agent Tools ([`tools.js`](tools.js))

Every tool has a clear name, a Gemini `functionDeclaration` JSON schema, input validation, and **helpful error messages** that guide the LLM to recover instead of crashing:

| Tool | Purpose | Self-Correcting Error Handling |
| :--- | :--- | :--- |
| `get_active_product` | Extracts title, price, store, country (`IN`/`US`), SKU & specs from the active Chrome tab | Explains if the tab isn't a product page so the agent uses manual input or informs the user |
| `search_ecommerce_store` | Opens an inactive Chrome background tab on a selected store, renders SPA cards, extracts listings, and always closes the tab | Rejects wrong-country or unselected stores with valid IDs; detects CAPTCHA/bot walls honestly and directs the LLM to `fallback_web_search` |
| `fallback_web_search` | Hybrid fallback using Gemini Google Search Grounding (`site:<store>`) when a store blocks, times out, or returns 0 cards | Reports clearly if fallback is disabled or no verifiable price exists in search results |
| `compare_and_rank_prices` | Computes exact savings (`amount` & `%`), ranks exact matches above variant mismatches, and flags suspicious `< 30%` accessory prices | Validates positive numeric prices and surfaces warnings if an offer looks like a case/cable |

---

## Final Response Contract ([`schema.js`](schema.js))

When the agent finishes calling tools, its final output must strictly match `FINAL_RESPONSE_SCHEMA` validated by `validateFinalAgentResponse`:

```json
{
  "product_name": "Apple iPhone 15 (128GB, Black)",
  "country": "IN",
  "currency": "INR",
  "best_store": "Flipkart",
  "best_price": 65499,
  "savings_amount": 4401,
  "savings_percent": 6.3,
  "recommendation": "Buy on Flipkart at ₹65,499 to save ₹4,401 (6.3%) compared to Amazon.in.",
  "caveats": ["Tata CLiQ price checked via Gemini Google Search fallback."]
}
```

If the model returns prose, markdown fences, mismatched country/currency, or missing fields, `agent.js` appends the exact validation error to `contents` and gives Gemini **1 automatic self-correction turn**.

---

## Supported Countries & Stores

Region auto-switches based on the active tab (`amazon.in` → **India**, `amazon.com` → **US**), and you can toggle **🇮🇳 IN | 🇺🇸 US** manually anytime in the popup header:

- **🇮🇳 India (`INR ₹`):** Amazon.in, Flipkart, Tata CLiQ, Croma, Reliance Digital
- **🇺🇸 United States (`USD $`):** Amazon.com, Walmart, Best Buy, Target, eBay

---

## Install & Run in Chrome (Load Unpacked)

1. Open Chrome and go to `chrome://extensions/`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the `Assignment 3` folder.
4. Click the **PriceScout Agent** toolbar icon and open **Settings (⚙)**:
   - Choose your model (**Gemini 3.8 Flash** is default — works on the Google AI Studio free tier).
   - Paste your Gemini API key (stored locally in `chrome.storage.local`, never committed) and click **Save Settings**.
5. Navigate to any product page on Amazon.in, Flipkart, Amazon.com, Walmart, etc.
6. Click **PriceScout Agent**:
   - Confirm the detected country (`🇮🇳 IN` / `🇺🇸 US`) and toggle which competing stores to check.
   - Click **Compare across N stores with Agent**.
   - Watch the **Reasoning Chain** tab stream every turn (`History: 1 → 3 → 5 → 7 msgs`), LLM thought, tool call, and raw JSON tool result live — then inspect the ranked deals and `schema.js`-verified verdict in the **Comparison** tab!

---

## Run Automated Tests & Live Demo

```bash
cd "Assignment 3"

# Run all 18 unit tests (stores, prices, extractors, schema.js, 4 custom tools, multi-turn agent loop)
node --test tests/*.test.mjs

# Optional: run a live multi-turn Gemini verification with your own Gemini API key
GEMINI_API_KEY="AIza..." node eval/live_demo.mjs
```

---

## Project Structure

- `manifest.json` — Manifest V3 extension config (`tabs`, `scripting`, `storage`, India/US store hosts).
- `stores.js` — 2-country (`IN` / `US`) 10-store registry, URL auto-detector, and search URL builders.
- `priceUtils.js` — Currency parser (`₹` lakhs & `$` decimals), delta formatter, and deal ranker.
- `extractors.js` — Self-contained DOM extractors for active product pages, store search cards, and honest CAPTCHA detection.
- `tools.js` — 4 custom tool schemas (`TOOL_DECLARATIONS`) + validating dispatcher (`executeTool`).
- `schema.js` — Final JSON response contract (`FINAL_RESPONSE_SCHEMA`), strict validator, and 1-retry error prompt builder.
- `gemini.js` — Multi-turn Gemini function-calling turn client + Google Search Grounding fallback.
- `agent.js` — Multi-turn `while` loop carrying full growing `contents` history across tool calls and recording the live reasoning trace.
- `background.js` — Manifest V3 service worker running the agent persistently and managing temporary background search tabs.
- `popup.html` / `popup.css` / `popup.js` — Toolbar popup UI with country switcher, store picker, live Reasoning Chain viewer, and Comparison cards.
- `tests/` — Automated Node.js unit tests (`core.test.mjs`, `extractors.test.mjs`, `schema.test.mjs`, `tools.test.mjs`, `agent.test.mjs`).
- `eval/live_demo.mjs` — CLI script to test a live multi-turn Gemini run from the terminal.
