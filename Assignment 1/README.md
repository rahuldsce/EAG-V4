# QuickRate — Currency Converter Chrome Extension

A fast, lightweight Chrome extension (Manifest V3) to convert between world currencies with live exchange rates, instant search, bidirectional editing, and offline fallback.

## Features

- **Live exchange rates (no API key needed):** Fetches daily mid-market rates from `open.er-api.com` with automatic failover to `api.frankfurter.dev` (ECB rates).
- **1-hour local caching + offline fallback:** Caches rates in `chrome.storage.local` so the popup opens instantaneously, and falls back to bundled reference rates when offline.
- **Bidirectional conversion:** Type into either the **From** or **To** input to convert in either direction in real time.
- **Searchable currency picker:** Search 160+ currencies by ISO code (`USD`, `INR`, `EUR`), name (`Rupee`, `Yen`), or symbol (`$`, `₹`, `€`) with full keyboard navigation (`↑`, `↓`, `Enter`, `Esc`).
- **Quick actions:** One-click swap (`Alt+S`), quick amount presets (`1`, `10`, `50`, `100`, `1,000`), and one-click copy of the converted value.
- **Remembers your last pair:** Automatically restores your last selected currencies and amount.

## Install in Chrome (Load Unpacked)

1. Open Chrome and navigate to `chrome://extensions/`.
2. Enable **Developer mode** using the toggle in the top-right corner.
3. Click **Load unpacked**.
4. Select the `currency-converter-extension` folder.
5. Pin **QuickRate** from the Chrome toolbar puzzle icon for one-click access.

## Project Structure

- `manifest.json` — Manifest V3 configuration and host permissions.
- `popup.html` / `popup.css` / `popup.js` — Popup interface, searchable currency drawer, and interaction logic.
- `rates.js` — Currency metadata, cross-rate math, formatting, caching, and live API failover.
- `icons/` — Extension icons (`16`, `32`, `48`, `128` px).
- `tests/rates.test.mjs` — Automated unit tests for conversion math, formatting, search, failover, and manifest validation.

## Run Tests

```bash
node --test tests/rates.test.mjs
```
