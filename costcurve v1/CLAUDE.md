# CLAUDE.md - CostCurve Developer Reference

Authoritative guide for AI assistants and developers working on CostCurve.

---

## Project Overview

Chrome Extension (MV3) that tracks grocery and utility spending. Pulls purchase/usage history from supported sites, stores locally via `chrome.storage.local`, renders interactive charts in the popup. No build step — plain ES modules loaded directly by Chrome.

---

## Architecture

### Entry points

| File | Role |
|---|---|
| `popup.html/js/css` | Extension popup UI — Chart.js charts, filter bar, resize |
| `background.js` | MV3 service worker — message router + fetch orchestrator |
| `adapters/<name>.content.js` | Per-site content scripts — auth extraction + API/scrape calls |

### Message flow

```
popup.js
  --> GET_ADAPTER         --> background.js  (returns storeId for active tab URL)
  --> FETCH_RECEIPTS      --> background.js
                              --> chrome.tabs.sendMessage --> content script
                                  --> site API (page context, live cookies)
                              <-- raw records
                              --> adapter.normalizeRecord()
                              --> storage.saveRecords()     (upsert by dedup key)
  <-- { ok: true, added, updated, warning? }  or  { ok: false, error }  (shown in popup)
  --> renderCharts()      reads chrome.storage.local

Amazon background batches (content script --> background, no popup involvement):
  amazon.content.js  --> AMAZON_RECORDS_BATCH --> background.js --> saveRecords()
                                              --> notifyPopup(STORAGE_UPDATED)
  amazon.content.js  --> AMAZON_FETCH_COMPLETE --> background.js
                                               --> notifyPopup(AMAZON_FETCH_COMPLETE)
  popup.js listens for STORAGE_UPDATED / AMAZON_FETCH_COMPLETE and re-renders silently
```

### Auth
Content scripts read login tokens from the page only while handling a fetch, use them for that request, and never store them or send them to the background. Do not add token storage.

---

## Key Implementation Details

### Permissions
- `storage` — chrome.storage.local
- `activeTab` — popup queries active tab
- `scripting` — programmatic injection (future)
- `tabs` — REQUIRED for `chrome.tabs.query({ url: [...] })`; without it the query silently returns []

### Background message handler pattern
`handleMessage()` returns a plain object; the listener does `.then(sendResponse).catch(...)`.
This guarantees `sendResponse` is called exactly once even if the handler throws.
Never call `sendResponse` directly inside `handleMessage` — always `return { ok, ... }`.

### Chart.js
Must be bundled locally as `chart.umd.min.js` — MV3 CSP blocks all external scripts.

### Storage schema
Key: `costcurve_data`
```js
{
  "<storeId>": {
    storeName: string,
    records: [
      {
        id: string,           // "<storeId>_<timestamp>_<random>"
        date: string,         // ISO 8601
        total: number,        // trip total in USD
        storeName: string,    // e.g. "Costco - ANYTOWN"
        items: [{
          name: string,
          price: number,      // unit price ($/item, $/lb, $/kWh, $/therm)
          qty: number,        // quantity or weight or usage volume
          unitPrice: number,  // explicit unit price (may differ from price for by-weight)
          unit: string,       // "each" | "lb"
        }],
        metadata: {}          // adapter-specific (orderId, receiptId, period, utilityType, ...)
      }
    ]
  }
}
```

### Writes (storage.js saveRecords)
- All writes go through `updateAll()`, which holds a `navigator.locks` lock shared by the worker and popup. Never write `costcurve_data` directly.
- A record with an existing key is updated in place, unless the new copy lost its items or total (incomplete fetch).

### Deduplication (storage.js dedupKey)
Priority order:
1. `metadata.orderId` — Amazon order ID
2. `metadata.receiptId` — Costco barcode/invoice
3. day + `metadata.transactionNumber` — Costco fallback (numbers repeat across days)
4. `record._id` — CPAU pre-built key (e.g. "cpau-elec-2024-03")
5. `metadata._id`
6. `metadata.period + utilityType` — CPAU fallback
7. `date + total` — last resort (can collide for same-day same-total trips)

When adding a new adapter: always populate at least one stable ID field in `metadata`.

### Item pricing convention
- **By-weight** (unit === "lb"): `price` = $/lb, `qty` = lbs. `price * qty` = line total.
  Detected from order text: `/lb` anywhere in the qty/price string.
  If `unitPrice` is 0 but `lineTotal` and `qty` are known, back-calculates: `unitPrice = lineTotal / qty`.
- **By-count** (unit === "each"): `price` = line total, `qty` = 1.
  `unitPrice` preserved separately for tooltip.
- **CPAU**: `price` = $/kWh or $/therm, `qty` = usage volume.

### Top Items chart
- Sorted by **purchase frequency** (dataPoints.length), ties broken by totalSpend.
- Y axis always plots **unit price** (never line total) — quantity changes don't distort the trend.
- Tooltip shows: `$/lb (X lb = $Y)` for weight items, `$P x Q = $T` for multi-qty, `$P` for single.

### Amazon lazy loading
- `FETCH_AMAZON_ORDERS` fetches current year eagerly, responds immediately.
- Older years fetched in background via `fetchOlderYearsInBackground()` in amazon.content.js.
- Each completed year sent as `AMAZON_RECORDS_BATCH` to background, which saves and notifies popup.
- Background fetch runs as long as the Amazon tab stays open; closing the popup does not stop it.
- Re-fetching is always safe — records are updated in place, never duplicated.

### Popup resize
Width saved to `costcurve_popup_width` in `chrome.storage.local`. Range 380–900px.
Drag handle in bottom-right corner. `chart.resize()` called during drag.

---

## Adapter Pattern

```js
class BaseAdapter {
  constructor({ storeId, storeName, hostPatterns }) { ... }
  matchesUrl(url) { ... }      // tests hostPatterns glob against url
  normalizeRecord(raw) { }     // override: raw data --> Record shape above
}
```

`registry.js` instantiates all adapters, exports `getAdapterForUrl(url)`.

### Adding a new store
1. `adapters/<name>.adapter.js` — extend BaseAdapter, implement normalizeRecord
2. `adapters/<name>.content.js` — listen for `FETCH_<NAME>` message, return `{ ok, data }`
3. `adapters/registry.js` — add `new YourAdapter()` to ADAPTERS
4. `manifest.json` — add host_permissions + content_scripts entry
5. `background.js fetchReceipts()` — add dispatch branch
6. Set `metadata.orderId` or similar stable ID for dedup

---

## Site-Specific Notes

### Costco
- Auth: `idToken` + `clientID` from `localStorage`
- API: `POST https://ecom-api.costco.com/ebusiness/order/v1/orders/graphql`
- Headers: `Costco-X-Authorization: Bearer <idToken>`, `Costco-X-Wcs-Clientid: <clientID>`
- Response: `data.receiptsWithCounts.receipts[]` -- full receipt + itemArray
- Dedup key: `metadata.receiptId` (transactionBarcode || invoiceNumber)

### Amazon + Whole Foods
- Auth: cookie presence check (ubid-main) + .nav-line-1 element
- Data: server-rendered HTML -- no API, must scrape DOM with DOMParser
- Order list: `GET /your-orders/orders?timeFilter=year-YYYY&startIndex=N`
- Order detail: `GET /gp/your-account/order-details?orderID=<id>` or fopo link
- Qty text format: "Qty: 1", "Qty: 0.42 lb", "Qty: 0.73 @ $8.99/lb"
- Whole Foods orders tagged with "Purchased at Whole Foods" in detail page, saved under storeId "wholefoods"
- Dedup key: `metadata.orderId`

### CPAU (City of Palo Alto Utilities)
- Auth: CSRF token from `#hdnCSRFToken` hidden input + session cookies (credentials: include)
- Electricity: `POST /Portal/dashboard.aspx/LoadUsageAjax` Type "K" (kWh) + Type "D" (dollars)
- Gas: `POST /Portal/dashboard.aspx/LoadGasUsageAjax` Type "C" (therms) + Type "D" (dollars)
- Response envelope: `{ d: "<JSON string>" }` -- unwrap: `JSON.parse(raw.d)`
- Data array: `parsed.objUsageGenerationResultSetTwo`
- Date format: MM/DD/YY -- handled by parseCpauDate()
- Records pre-normalised in content script; adapter is pass-through
- Dedup key: `record._id` ("cpau-elec-2024-03", "cpau-gas-2024-03")
- API returns ~12 months; older records accumulate permanently in storage

### CVS
- `cvs.content.js` runs in the page's MAIN world to reach CVS's webpack modules. `chrome.runtime` messaging does not exist there, so it has no manifest entry and no message listener.
- `fetchCvsReceipts()` injects it with `chrome.scripting.executeScript`, calls `window.__costcurve_cvs_fetch(monthsBack)` and uses the returned `{ ok, data | error }`.
- The orders module is found by method names, not id. It is not present on the homepage; use `/account/order/order-history`.
- Dedup key: `metadata.orderId`

---

## Common Bugs and Fixes

| Symptom | Cause | Fix |
|---|---|---|
| "Costco content script not loaded" | chrome.tabs.query silently returns [] | Ensure "tabs" in manifest.json permissions |
| "Receiving end does not exist" after reloading the extension | Open tabs keep the old, disconnected script | Use askContentScript() in background.js, which injects the script and retries |
| "Message channel closed before response" | sendResponse not guaranteed to be called | handleMessage returns value, listener does .then(sendResponse) |
| Top Items chart plots $0 for some trips | unitPrice not parsed; lineTotal exists | Adapter back-calculates: unitPrice = lineTotal / qty |
| Duplicate records on re-fetch | No stable ID, so the key falls back to date + total | Set `metadata.orderId` or similar in the adapter |
| File corrupted with markdown links | AI wrote [foo](http://foo) in JS | Rewrite via bash heredoc; grep -c 'http://' to verify |
| File truncated or stale in bash | Sandbox cache lag | Use bash cat > heredoc; verify with tail immediately |

---

## File Writing Rules (for AI assistants)

- ALWAYS use bash `cat > file << 'ENDOFFILE'` heredocs to write JS files
- ALWAYS verify with `file <path>` (must say ASCII or UTF-8, not binary) and `wc -l`
- ALWAYS run `grep -c 'http://'` after writing -- must return 0
- NEVER use Unicode em-dashes (--) or smart quotes in JS files -- use plain ASCII
- NEVER call sendResponse directly in handleMessage -- return the value instead
- After any file change, reload the extension at chrome://extensions/
