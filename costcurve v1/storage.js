/**
 * storage.js - CostCurve central data layer
 *
 * Schema stored in chrome.storage.local under key "costcurve_data":
 * {
 *   "<storeId>": {
 *     "storeName": "Costco",
 *     "_keys": { "<dedupKey>": true },
 *     "records": [
 *       {
 *         "id": "<uuid>",
 *         "date": "<ISO8601>",
 *         "total": <number>,
 *         "items": [
 *           { "name": "<string>", "price": <number>, "qty": <number>,
 *             "unitPrice": <number>, "unit": "each"|"lb" }
 *         ],
 *         "metadata": {}
 *       }
 *     ]
 *   }
 * }
 */

const STORAGE_KEY = "costcurve_data";

export async function loadAll() {
  return new Promise((resolve) => {
    chrome.storage.local.get(STORAGE_KEY, (result) => {
      resolve(result[STORAGE_KEY] || {});
    });
  });
}

async function saveAll(data) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [STORAGE_KEY]: data }, resolve);
  });
}

/**
 * Derive a stable dedup key so re-fetching never creates duplicates.
 *
 * Priority:
 *  1. metadata.orderId        - Amazon order ID
 *  2. metadata.receiptId      - Costco transaction barcode / invoice number
 *  3. metadata.transactionNumber - Costco transaction number fallback
 *  4. record._id              - CPAU pre-built key ("cpau-elec-2024-03")
 *  5. metadata._id            - adapter-set key
 *  6. metadata.period         - CPAU period fallback ("2024-03")
 *  7. date + total            - last resort
 */
function dedupKey(storeId, record) {
  const m = record.metadata || {};
  if (m.orderId)           return storeId + ":" + m.orderId;
  if (m.receiptId)         return storeId + ":" + m.receiptId;
  if (m.transactionNumber) return storeId + ":" + m.transactionNumber;
  if (record._id)          return storeId + ":" + record._id;
  if (m._id)               return storeId + ":" + m._id;
  if (m.period)            return storeId + ":" + m.period + ":" + (m.utilityType || "");
  const day = (record.date || "").slice(0, 10);
  return storeId + ":" + day + ":" + (record.total || 0);
}

/**
 * Add a purchase record, skipping exact duplicates.
 * @returns {string|null} new record id, or null if duplicate
 */
export async function addRecord(storeId, storeName, record) {
  const data = await loadAll();
  if (!data[storeId]) {
    data[storeId] = { storeName, records: [], _keys: {} };
  }
  if (!data[storeId]._keys) {
    const keys = {};
    for (const r of data[storeId].records) {
      keys[dedupKey(storeId, r)] = true;
    }
    data[storeId]._keys = keys;
  }

  const key = dedupKey(storeId, record);
  if (data[storeId]._keys[key]) return null;

  const id = storeId + "_" + Date.now() + "_" + Math.random().toString(36).slice(2);
  data[storeId]._keys[key] = true;
  data[storeId].records.push({ id, ...record });
  await saveAll(data);
  return id;
}

/**
 * Fetch all records for a store, sorted oldest-first.
 */
export async function getRecordsForStore(storeId) {
  const data = await loadAll();
  const store = data[storeId];
  if (!store) return [];
  return [...store.records].sort((a, b) => new Date(a.date) - new Date(b.date));
}

/**
 * Filter records by a time window.
 */
export function filterByWindow(records, window) {
  if (window === "ALL") return records;
  const now = new Date();
  let cutoff;
  switch (window) {
    case "1D":  cutoff = new Date(now - 1 * 24 * 3600 * 1000); break;
    case "1W":  cutoff = new Date(now - 7 * 24 * 3600 * 1000); break;
    case "1M":  cutoff = new Date(now); cutoff.setMonth(cutoff.getMonth() - 1); break;
    case "3M":  cutoff = new Date(now); cutoff.setMonth(cutoff.getMonth() - 3); break;
    case "1Y":  cutoff = new Date(now); cutoff.setFullYear(cutoff.getFullYear() - 1); break;
    case "YTD": cutoff = new Date(now.getFullYear(), 0, 1); break;
    case "5Y":  cutoff = new Date(now); cutoff.setFullYear(cutoff.getFullYear() - 5); break;
    default:    return records;
  }
  return records.filter((r) => new Date(r.date) >= cutoff);
}

/**
 * Aggregate top N items by total spend across the given records.
 *
 * Ranking uses total spend (price * qty) so high-frequency or
 * expensive items surface to the top.
 *
 * The Y axis of the Top Items chart always plots UNIT PRICE, not line
 * total, so quantity changes don't distort the trend signal.
 * For by-weight items (unit === "lb") unit price is $/lb.
 * For everything else it is the per-item price.
 *
 * @returns {{ name, totalSpend, byWeight, dataPoints[] }[]}
 */
export function getTopItems(records, topN = 10) {
  const itemMap = {};
  for (const record of records) {
    for (const item of record.items || []) {
      const key       = item.name.toLowerCase().trim();
      const byWeight  = item.unit === "lb";
      const qty       = item.qty || 1;
      const lineTotal = item.price * qty;

      // Unit price to plot: prefer explicit unitPrice field, fall back to item.price.
      // For Amazon packaged goods price IS already the line total and qty=1,
      // so unitPrice === price === line total, which is correct.
      // For Costco, price is unit price and qty may be >1.
      // For by-weight items, price is $/lb.
      const unitPrice = (item.unitPrice != null && item.unitPrice > 0)
        ? item.unitPrice
        : item.price;

      if (!itemMap[key]) {
        itemMap[key] = { name: item.name, totalSpend: 0, byWeight, dataPoints: [] };
      }
      itemMap[key].totalSpend += lineTotal;

      itemMap[key].dataPoints.push({
        date:      record.date,
        price:     unitPrice,    // Y axis: always unit price
        lineTotal: lineTotal,    // actual spend this trip (for tooltip)
        qty:       qty,
        unitPrice: unitPrice,
        unit:      item.unit || "each",
      });
    }
  }
  return Object.values(itemMap)
    .sort((a, b) => b.dataPoints.length - a.dataPoints.length || b.totalSpend - a.totalSpend)
    .slice(0, topN);
}

/**
 * Delete all data for a store.
 */
export async function clearStore(storeId) {
  const data = await loadAll();
  delete data[storeId];
  await saveAll(data);
}

/**
 * Export entire data store as a JSON string.
 */
export async function exportJSON() {
  const data = await loadAll();
  return JSON.stringify(data, null, 2);
}
