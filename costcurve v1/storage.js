/**
 * storage.js - CostCurve central data layer
 *
 * Schema stored in chrome.storage.local under key "costcurve_data":
 * {
 *   "<storeId>": {
 *     "storeName": "Costco",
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
const WRITE_LOCK  = "costcurve_data_write";

export async function loadAll() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  return result[STORAGE_KEY] || {};
}

/**
 * Run a load -> change -> save cycle under a lock shared by the service worker
 * and the popup, so overlapping writes cannot drop each other's records.
 * Rejects if the save fails (for example, storage quota exceeded).
 */
async function updateAll(change) {
  return navigator.locks.request(WRITE_LOCK, async () => {
    const data   = await loadAll();
    const result = change(data);
    await chrome.storage.local.set({ [STORAGE_KEY]: data });
    return result;
  });
}

/**
 * Derive a stable dedup key so re-fetching never creates duplicates.
 *
 * Priority:
 *  1. metadata.orderId        - Amazon order ID
 *  2. metadata.receiptId      - Costco transaction barcode / invoice number
 *  3. day + metadata.transactionNumber - Costco fallback (numbers repeat across days)
 *  4. record._id              - CPAU pre-built key ("cpau-elec-2024-03")
 *  5. metadata._id            - adapter-set key
 *  6. metadata.period         - CPAU period fallback ("2024-03")
 *  7. date + total            - last resort
 */
function dedupKey(storeId, record) {
  const m = record.metadata || {};
  if (m.orderId)           return storeId + ":" + m.orderId;
  if (m.receiptId)         return storeId + ":" + m.receiptId;
  const day = (record.date || "").slice(0, 10);
  if (m.transactionNumber) return storeId + ":" + day + ":txn" + m.transactionNumber;
  if (record._id)          return storeId + ":" + record._id;
  if (m._id)               return storeId + ":" + m._id;
  if (m.period)            return storeId + ":" + m.period + ":" + (m.utilityType || "");
  return storeId + ":" + day + ":" + (record.total || 0);
}

// JSON with sorted keys: chrome.storage does not preserve key order
function canonical(value) {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
      : v
  );
}

// Some sites list an order's items in a different order each time
function sameRecord(a, b) {
  const comparable = (r) => canonical({ ...r, items: (r.items || []).map(canonical).sort() });
  return comparable(a) === comparable(b);
}

// True if replacing existing with incoming would drop items or the total,
// which means the re-fetch was incomplete rather than the purchase changing.
function losesDetail(existing, incoming) {
  const hadItems = (existing.items || []).length > 0;
  const hasItems = (incoming.items || []).length > 0;
  return (hadItems && !hasItems) || (!!existing.total && !incoming.total);
}

/**
 * Save records for a store. A record already stored (same dedup key) is
 * updated in place, so partial bills and incomplete orders are corrected by a
 * later refresh. It is left alone if the new copy has less detail.
 * @returns {{ added: number, updated: number }}
 */
export async function saveRecords(storeId, storeName, records) {
  if (records.length === 0) return { added: 0, updated: 0 };
  return updateAll((data) => {
    const store = data[storeId] || (data[storeId] = { storeName, records: [] });
    delete store._keys; // index stored by older versions, no longer used

    const indexByKey = new Map(store.records.map((r, i) => [dedupKey(storeId, r), i]));
    let added = 0;
    let updated = 0;
    for (const record of records) {
      const key = dedupKey(storeId, record);
      const i   = indexByKey.get(key);
      if (i === undefined) {
        const id = storeId + "_" + Date.now() + "_" + Math.random().toString(36).slice(2);
        indexByKey.set(key, store.records.length);
        store.records.push({ id, ...record });
        added++;
        continue;
      }
      const existing = store.records[i];
      const next     = { id: existing.id, ...record };
      if (losesDetail(existing, record) || sameRecord(existing, next)) continue;
      store.records[i] = next;
      updated++;
    }
    return { added, updated };
  });
}

/**
 * Remove orders from a store by order ID (used when an order belongs elsewhere).
 */
export async function removeOrders(storeId, orderIds) {
  if (orderIds.length === 0) return;
  const ids = new Set(orderIds);
  await updateAll((data) => {
    const store = data[storeId];
    if (store) store.records = store.records.filter((r) => !ids.has((r.metadata || {}).orderId));
  });
}

/**
 * Erase metadata fields from every stored record.
 */
export async function removeMetadata(fields) {
  await updateAll((data) => {
    for (const store of Object.values(data)) {
      for (const record of store.records) {
        for (const field of fields) delete (record.metadata || {})[field];
      }
    }
  });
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
      // Returns, unmatched discounts and free items say nothing about the price
      if (!(item.price > 0) || item.qty < 0) continue;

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
  await updateAll((data) => { delete data[storeId]; });
}

/**
 * Export entire data store as a JSON string.
 */
export async function exportJSON() {
  const data = await loadAll();
  return JSON.stringify(data, null, 2);
}
