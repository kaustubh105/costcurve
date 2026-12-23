# CostCurve

> Track grocery and utility prices over time — right in your browser.

CostCurve is a Chrome Extension (Manifest V3) that collects your purchase and utility history from supported sites when you click refresh. All data is stored locally in your browser. The popup shows charts suited to the site you are on. Stores get:

- **Spending Trend** — total spend over time, filterable by 1D / 1W / 1M / 3M / 1Y / YTD / 5Y / All
- **Top Items** — unit price history per item, sorted by purchase frequency (staples first). By-weight items (produce, hot bar) plot $/lb; everything else plots price per item. Hover for qty and line total.

City of Palo Alto Utilities gets a monthly bill chart, plus usage and unit rate for electricity and gas. Silicon Valley Power gets the same for electricity.

The popup is resizable — drag the handle in the bottom-right corner (380px–900px, saved across sessions).

---

## Supported Sites

| Site | Data fetched |
|---|---|
| Costco (costco.com) | Full receipt history via GraphQL API (as far back as Costco provides) |
| Amazon (amazon.com) | Order history scraped from order pages (up to 3 years, lazy-loaded) |
| Whole Foods (via Amazon) | Orders tagged "Purchased at Whole Foods Market", fetched alongside Amazon |
| City of Palo Alto Utilities | Monthly electricity (kWh) + gas (therms) usage and cost |
| Silicon Valley Power (mua.santaclaraca.gov) | Monthly electricity bills and usage (kWh) |
| CVS (cvs.com) | Order history (18 months), refreshed from the order history page |
| Target (target.com) | Online orders. In-store purchases are not supported yet |
| PG&E, Con Edison, National Grid | Experimental: reads the billing history page you have open |

---

## Installation

1. Clone or download this repo
2. Download Chart.js locally: save `chart.umd.min.js` from [cdnjs](https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js) into `costcurve v1/`
3. Open Chrome → `chrome://extensions/` → enable **Developer mode**
4. Click **Load unpacked** → select the `costcurve v1/` folder
5. Navigate to a supported site while logged in
6. Click the CostCurve icon → click **↺ Refresh** to fetch data

---

## How It Works

### Data flow

1. Popup opens → asks background which adapter matches the active tab URL
2. User clicks ↺ Refresh → popup sends `FETCH_RECEIPTS` to background
3. The site's adapter finds its open tab and injects its content script if needed
4. The content script reads the site in page context (live login included) and returns raw data
5. Background normalises records via the adapter and saves to `chrome.storage.local`
6. Popup reads storage and draws the adapter's charts

### Amazon lazy loading

Amazon fetches only the current year eagerly and responds immediately (so the popup renders fast). Older years are fetched in the background year-by-year, with each completed year sent to the service worker as an `RECORDS_BATCH` message. The popup auto-refreshes its charts as batches arrive. A pulsing "Loading older orders…" pill shows while background fetching is in progress.

The background fetch continues as long as the Amazon tab stays open — closing the popup does not stop it.

### Deduplication

Every record gets a stable dedup key before being saved. Re-fetching updates the stored record and never creates duplicates:

| Source | Key |
|---|---|
| Amazon | `orderId` (e.g. `123-4567890-1234567`) |
| Costco | `receiptId` (transaction barcode) or `transactionNumber` |
| CPAU | `_id` (e.g. `cpau-elec-2024-03`) |
| Fallback | `date + total` |

This means CPAU data accumulates permanently month over month — the API only returns ~12 months but older records are kept.

### By-weight items

Items sold by weight (produce, hot bar, salad bar) are detected from the order text (`/lb` in qty or price). For these items:
- `price` = $/lb (unit price), `qty` = weight in lbs
- `price × qty` = line total (used for Spending Trend)
- Top Items chart plots $/lb so purchase quantity doesn't distort the price trend

### Storage format

All data lives in `chrome.storage.local` under key `costcurve_data`:

```json
{
  "amazon": {
    "storeName": "Amazon",
    "records": [...]
  },
  "cpau": { ... }
}
```

Each record: `{ id, date, total, storeName, items: [{ name, price, qty, unitPrice, unit }], metadata }`.

---

## Clearing Data

Click the **⊘** button in the popup header to clear all stored data for the current store (confirmation required). This is useful after an adapter fix to force a clean re-fetch.

---

## Adding a New Store

A new site needs only its own two files, one line in `adapters/registry.js` and its URLs in `manifest.json`. The steps are in [CLAUDE.md](CLAUDE.md), and the full contract is in `adapters/adapter.interface.js`.

Run the tests from the project folder with `npm install` (first time) and `npm test`.

---

## Files

```
costcurve v1/
├── manifest.json                       MV3 manifest
├── background.js                       Service worker: message router + fetch orchestrator
├── storage.js                          chrome.storage.local read/write, dedup, filtering, aggregation
├── popup.html / popup.js / popup.css   Extension popup UI
├── charts.js                           Chart types used by adapters
├── chart.umd.min.js                    Chart.js 4.4.1 (bundled locally — MV3 CSP requirement)
└── adapters/
    ├── adapter.interface.js            BaseAdapter: the adapter contract
    ├── registry.js                     List of supported sites
    ├── site.js                         Helpers for reaching a site's tab
    ├── bill.adapter.js / bills.content.js  Shared billing-page reader
    ├── costco.adapter.js / .content.js Costco GraphQL receipt history
    ├── amazon.adapter.js / .content.js Amazon + Whole Foods order scraper
    ├── cpau.adapter.js / .content.js   CPAU electricity + gas (LoadUsageAjax)
    ├── svp.adapter.js / .content.js    Silicon Valley Power bills + usage
    ├── utility.charts.js               Bill and usage charts shared by utilities
    ├── target.adapter.js / .content.js Target online orders
    ├── wholefoods.adapter.js           Uses Amazon order history
    ├── pge.adapter.js / .content.js    Billing page (experimental)
    ├── coned.adapter.js / .content.js  Billing page (experimental)
    └── nationalgrid.adapter.js / .content.js  Billing page (experimental)
```

---

## Known Limitations

- **Chart.js must be bundled locally** — MV3 CSP blocks external script sources
- **`tabs` permission required** — `chrome.tabs.query({ url })` silently returns `[]` without it
- **CPAU requires the dashboard page** — CSRF token only present after logging in to mycpau.cityofpaloalto.org
- **Amazon fetch stops if the Amazon tab is closed** mid-fetch; re-fetching is safe (dedup prevents duplicates)
- PG&E, Con Edison and National Grid have not been checked against real accounts
