/**
 * background.js - CostCurve Service Worker
 *
 * Fetches and saves records for any adapter. Nothing here is specific to a
 * store: see adapters/adapter.interface.js.
 */

import { saveRecords, removeOrders, removeMetadata } from "./storage.js";
import { getAdapterForUrl, getAdapterById } from "./adapters/registry.js";

// Older versions saved site login tokens, membership numbers and shop addresses.
// Nothing used them, so remove any that are still there.
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.remove("costcurve_auth_tokens");
  removeMetadata(["membershipNumber", "warehouseAddress"]);
});

// Broadcast a message to the popup if it is open (ignore if not)
function notifyPopup(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {});
}

// Each case returns a plain object; the listener calls sendResponse with it.
// This guarantees sendResponse is always called exactly once.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message)
    .then(sendResponse)
    .catch((err) => {
      console.error("[CostCurve] background error:", err);
      sendResponse({ ok: false, error: err.message });
    });
  return true; // keep channel open for async response
});

async function handleMessage(message) {
  switch (message.type) {

    case "GET_ADAPTER": {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const url  = tabs[0] && tabs[0].url ? tabs[0].url : "";
      const adapter = getAdapterForUrl(url);
      return { ok: true, storeId: adapter ? adapter.storeId : null };
    }

    case "FETCH_RECEIPTS": {
      return { ok: true, ...(await refresh(message.storeId)) };
    }

    // More records from a site whose content script keeps fetching after it replied
    case "RECORDS_BATCH": {
      await saveRaw(getAdapterById(message.storeId), message.records);
      notifyPopup({ type: "STORAGE_UPDATED", storeId: message.storeId });
      return { ok: true };
    }

    case "FETCH_COMPLETE": {
      notifyPopup({ type: "BACKGROUND_FETCH_DONE", storeId: message.storeId, failed: message.failed });
      return { ok: true };
    }

    default:
      return { ok: false, error: "Unknown message type: " + message.type };
  }
}

// Anything thrown here is shown to the user in the popup.
async function refresh(storeId) {
  const adapter  = getAdapterById(storeId);
  const source   = getAdapterById(adapter.fetchVia);
  const response = await source.fetchRaw();
  if (!response || !response.ok) {
    throw new Error((response && response.error) || "Could not read data from " + source.storeName + ".");
  }
  const saved = await saveRaw(source, response.data);
  return { ...saved, warning: response.warning, backgroundFetching: !!response.backgroundFetching };
}

async function saveRaw(adapter, raws) {
  const byStore = Object.fromEntries(adapter.storeIds.map((id) => [id, []]));
  for (const raw of raws) {
    const record = adapter.normalizeRecord(raw);
    byStore[adapter.storeIdFor(record)].push(record);
  }

  const total = { added: 0, updated: 0 };
  for (const [storeId, records] of Object.entries(byStore)) {
    const saved = await saveRecords(storeId, getAdapterById(storeId).storeName, records);
    total.added   += saved.added;
    total.updated += saved.updated;

    // An order belongs to one store; drop copies filed under a sibling before
    const orderIds = records.map((r) => r.metadata.orderId).filter(Boolean);
    for (const other of adapter.storeIds) {
      if (other !== storeId) await removeOrders(other, orderIds);
    }
  }
  return total;
}
