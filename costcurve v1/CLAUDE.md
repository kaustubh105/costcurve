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
| `popup.html/js/css` | Popup UI: filter bar, refresh, status, resize |
| `charts.js` | Draws the chart types an adapter can ask for |
| `background.js` | MV3 service worker: runs an adapter's fetch, saves the result |
| `storage.js` | Reads, writes, dedup, time filter, top-items aggregation |
| `adapters/registry.js` | The list of supported sites |
| `adapters/<name>.adapter.js` | Everything about one site: URLs, fetch options, charts, normalising |
| `adapters/<name>.content.js` | Reads the site; injected only when the user refreshes |
| `adapters/site.js` | Helpers for finding a site's tab and talking to its script |

`background.js`, `popup.js`, `charts.js` and `storage.js` must never name a store. `tests/registry.test.js` enforces this.

### Message flow

```
popup.js
  --> GET_ADAPTER     --> background.js   (storeId for the active tab)
  --> FETCH_RECEIPTS  --> background.js refresh()
                          --> adapter(fetchVia).fetchRaw()
                              --> COSTCURVE_FETCH { options } --> content script --> site
                              <-- { ok, data, warning?, backgroundFetching? } or { ok: false, error }
                          --> adapter.normalizeRecord(), storeIdFor()
                          --> storage.saveRecords()     (upsert by dedup key)
  <-- { ok: true, added, updated, warning?, backgroundFetching } or { ok: false, error }  (shown in popup)

Content scripts that keep fetching after replying (Amazon's older years):
  RECORDS_BATCH  { storeId, records } --> saved, popup gets STORAGE_UPDATED
  FETCH_COMPLETE { storeId, failed }  --> popup gets BACKGROUND_FETCH_DONE
```

There are no manifest `content_scripts`. `askContentScript()` injects a script when a tab does not answer, which also covers tabs left open across an extension reload.

### Auth
Content scripts read login tokens from the page only while handling a fetch, use them for that request, and never store them or send them to the background. Do not add token storage.

---

## Key Implementation Details

### Permissions
- `storage` — chrome.storage.local
- `scripting` — injects content scripts on refresh
- `host_permissions` — only sites in use. They also let `chrome.tabs.query` see those tabs' URLs, so do not add `tabs`: it makes Chrome warn "Read your browsing history"
- After any change here, update `store/listing.md` and `store/privacy-policy.md`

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
        total: number,        // trip total in the store's currency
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
- The content script fetches the current year, replies, then fetches older years and sends each as `RECORDS_BATCH`.
- This runs as long as the Amazon tab stays open; closing the popup does not stop it.
- Re-fetching is always safe — records are updated in place, never duplicated.

### Popup resize
Width saved to `costcurve_popup_width` in `chrome.storage.local`. Range 380–900px.
Drag handle in bottom-right corner. Every chart's `resize()` is called during drag.

---

## Adapter Pattern

The contract, including every constructor option and the chart definitions, is documented in `adapters/adapter.interface.js`.

### Adding a new store
1. `adapters/<name>.adapter.js` — extend `BaseAdapter` and implement `normalizeRecord`. Utilities with usage data can use the charts in `utility.charts.js`.
2. `adapters/<name>.content.js` — answer `COSTCURVE_FETCH`.
3. `adapters/registry.js` — add it to ADAPTERS
4. `manifest.json` — add its `hostPatterns` to `host_permissions`
5. Set a stable ID in `metadata` (`orderId` or similar) for dedup
6. Add a test with fake pages, then run `npm test`

### Charts
An adapter's `charts` list decides what the popup shows: `spending`, `topItems` or `series` (your own lines and metrics). The default is spending + top items. Never put two units on one y axis; use separate charts or `metrics`.

### Tests
`npm test` runs `tests/*.test.js` in parallel against the real extension in headless Chromium with fake sites. Set `SHOTS=<folder>` to save popup screenshots.

---

## Site-Specific Notes

### Costco
- Auth: `idToken` + `clientID` from `localStorage`
- API: `POST https://ecom-api.costco.com/ebusiness/order/v1/orders/graphql`
- Headers: `Costco-X-Authorization: Bearer <idToken>`, `Costco-X-Wcs-Clientid: <clientID>`
- Response: `data.receiptsWithCounts.receipts[]` -- full receipt + itemArray
- Discounts are separate lines named `/<itemNumber>`; the adapter subtracts them from that item and keeps the amount in `item.discount`
- Asks for 5 years, but Costco may return less
- Dedup key: `metadata.receiptId` (transactionBarcode || invoiceNumber)

### Amazon + Whole Foods
- Auth: session cookies; signed out, the order list is Amazon's sign-in page
- Data: server-rendered HTML -- no API, must scrape DOM with DOMParser
- Order list: `GET /your-orders/orders?timeFilter=year-YYYY`, then follow the Next link
- Order detail: the link on each order card. Regular orders tag each part with `data-component` (itemTitle, unitPrice)
- Whole Foods qty text: "Qty: 1", "Qty: 0.42 lb", "Qty: 0.73 @ $8.99/lb"
- Whole Foods orders have a "Purchased at Whole Foods" heading and are saved under storeId "wholefoods". Do not search the whole page: the site menu says "Whole Foods" everywhere
- Dedup key: `metadata.orderId`

### CPAU (City of Palo Alto Utilities)
- Auth: CSRF token from `#hdnCSRFToken` hidden input + session cookies (credentials: include)
- Electricity: `POST /Portal/dashboard.aspx/LoadUsageAjax` Type "K" (kWh) + Type "D" (dollars)
- Gas: `POST /Portal/dashboard.aspx/LoadGasUsageAjax` Type "C" (therms) + Type "D" (dollars)
- Response envelope: `{ d: "<JSON string>" }` -- unwrap: `JSON.parse(raw.d)`
- Data array: `parsed.objUsageGenerationResultSetTwo`
- A month has one row per price tier reached; `totalByDate()` adds them. A "TierMUsage" row is already the total
- Date format: MM/DD/YY -- handled by parseCpauDate()
- Records pre-normalised in content script; adapter is pass-through
- Dedup key: `record._id` ("cpau-elec-2024-03", "cpau-gas-2024-03")
- API returns ~12 months; older records accumulate permanently in storage

### Silicon Valley Power (City of Santa Clara)
- Bills are on `mua.santaclaraca.gov` ("My Utilities Account"), not siliconvalleypower.com
- Auth: login cookies. Signed out, data URLs answer with the login page (HTML), not an error code
- Data: `GET /CC/connect/users/bill/data/GetBillingHistory.xml&year=YYYY...` and `GetElectricReadingHistory.xml&year=YYYY...`; the `&` straight after `.xml` is correct
- XML rows have unnamed cells. Bills: date, brought forward, amount, total, description. Readings: meter, date, current, previous, days, type, usage, unit, time of use
- Use the bill amount, not the total: the total includes any unpaid earlier balance
- Readings are matched to the first bill on or after them
- Dedup key: `record._id` ("svp-2024-03-16", the bill date)

### Target
- API: `GET https://api.target.com/post_orders/v1/orders/history` (list) and `/post_orders/v1/<order_number>` (items and prices)
- Auth: login cookies + `x-api-key`, a public key found in the page's inline config
- Online orders only. In-store purchases use a different endpoint, `guest_order_aggregations/v1/order_history` with `order_purchase_type=STORE`
- Dedup key: `metadata.orderId`

### Zepto
- Charges in rupees: the adapter sets `currencySymbol`. Records do not store a currency
- Zepto's order API needs signed requests. Do not imitate the signature: `zepto.content.js` opens Zepto's own pages in an invisible frame and reads what they show
- List: `/account/orders`, one `[data-testid="order-card"]` per order. Items: `/order/<id>`, one `[data-testid="order-item-tile"]` per item
- The frame must be in the visible area and the tab in front, or the rest of the page never loads. "Bill Summary" comes after the items, so it marks them complete
- An item's price is for the whole line, after vouchers. Order totals include fees
- Only delivered orders are saved. The 12 newest are returned at once, older ones as `RECORDS_BATCH`
- Paging of long lists is only tested on fake pages
- Dedup key: `metadata.orderId`

### CVS
- `cvs.content.js` runs in the page's MAIN world to reach CVS's webpack modules. `chrome.runtime` messaging does not exist there, so it has no message listener.
- `CvsAdapter.fetchRaw()` injects it with `callPageScript()`, which calls `window.__costcurve_cvs_fetch(options)` and returns its `{ ok, data | error }`.
- The orders module is found by method names, not id. It is not present on the homepage; use `/account/order/order-history`.
- Dedup key: `metadata.orderId`

---

## Common Bugs and Fixes

| Symptom | Cause | Fix |
|---|---|---|
| "Receiving end does not exist" after reloading the extension | Open tabs keep the old, disconnected script | Use askContentScript() in adapters/site.js, which injects the script and retries |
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
