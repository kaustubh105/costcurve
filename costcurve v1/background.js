/**
 * background.js - CostCurve Service Worker
 */

import { saveRecords, removeOrders } from "./storage.js";
import { getAdapterForUrl } from "./adapters/registry.js";
import { CostcoAdapter }    from "./adapters/costco.adapter.js";
import { CpauAdapter }      from "./adapters/cpau.adapter.js";
import { AmazonAdapter }    from "./adapters/amazon.adapter.js";
import { CvsAdapter }       from "./adapters/cvs.adapter.js";

// Older versions copied site login tokens and cookies into storage. Nothing
// used them, so remove any that are still there.
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.remove("costcurve_auth_tokens");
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
      return adapter
        ? { ok: true, storeId: adapter.storeId, storeName: adapter.storeName }
        : { ok: true, storeId: null, storeName: null };
    }

    case "FETCH_RECEIPTS": {
      const { storeId } = message;
      const result = await fetchReceipts(storeId);
      return { ok: true, ...result };
    }

    // Batch of older-year records pushed by amazon.content.js
    case "AMAZON_RECORDS_BATCH": {
      const { records, year } = message.data || {};
      const { added, updated } = await saveAmazonRecords(records || []);
      console.log("[CostCurve] Amazon batch " + year + ": " + added + " new, " + updated + " updated.");
      notifyPopup({ type: "STORAGE_UPDATED", storeId: "amazon" });
      return { ok: true };
    }

    case "AMAZON_FETCH_COMPLETE": {
      console.log("[CostCurve] Amazon: all years fetched.");
      const failedYears = (message.data && message.data.failedYears) || [];
      notifyPopup({ type: "AMAZON_FETCH_COMPLETE", failedYears });
      return { ok: true };
    }

    default:
      return { ok: false, error: "Unknown message type: " + message.type };
  }
}

// Each fetcher returns { added, updated } plus optional warning / backgroundFetching.
// Anything it throws is shown to the user in the popup.
async function fetchReceipts(storeId) {
  if (storeId === "costco")                              return fetchCostcoReceipts();
  if (storeId === "cpau")                                return fetchCpauReceipts();
  if (storeId === "amazon" || storeId === "wholefoods") return fetchAmazonReceipts();
  if (storeId === "cvs")                                 return fetchCvsReceipts();
  throw new Error("Refreshing this site is not supported yet.");
}

// Send a message to a site's content script. Tabs that were open when the
// extension was installed, updated or reloaded have no working script, so if
// nothing answers, inject it and try once more.
async function askContentScript(tabId, file, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (err) {
    if (!err.message || !err.message.includes("Receiving end does not exist")) throw err;
    await chrome.scripting.executeScript({ target: { tabId }, files: [file] });
    return chrome.tabs.sendMessage(tabId, message);
  }
}

// ---------- Costco ----------

async function fetchCostcoReceipts() {
  const tabs = await chrome.tabs.query({
    url: ["https://www.costco.com/*", "https://www.costco.ca/*"],
  });
  if (tabs.length === 0) {
    throw new Error("Please open Costco.com in a tab (while logged in) and try again.");
  }

  const endDate   = new Date();
  const startDate = new Date(endDate);
  startDate.setFullYear(startDate.getFullYear() - 5);
  const fmt = (d) => d.toLocaleDateString("en-US", { year: "numeric", month: "2-digit", day: "2-digit" });

  const response = await askContentScript(tabs[0].id, "adapters/costco.content.js", {
    type: "FETCH_COSTCO_RECEIPTS",
    data: { startDate: fmt(startDate), endDate: fmt(endDate) },
  });

  if (!response || !response.ok) {
    throw new Error((response && response.error) || "Failed to fetch receipts from Costco.");
  }

  const adapter = new CostcoAdapter();
  const records = (response.data || []).map((raw) => adapter.normalizeRecord(raw));
  return saveRecords("costco", "Costco", records);
}

// ---------- CPAU ----------

async function fetchCpauReceipts() {
  const tabs = await chrome.tabs.query({
    url: [
      "https://mycpau.cityofpaloalto.org/*",
      "https://www.cityofpaloalto.org/*",
      "https://cpau.com/*",
      "https://*.cpau.com/*",
    ],
  });
  if (tabs.length === 0) {
    throw new Error("Please open mycpau.cityofpaloalto.org in a tab (while logged in) and try again.");
  }

  const now       = new Date();
  const startDate = new Date(now.getFullYear() - 3, 0, 1).toISOString();
  const endDate   = now.toISOString();

  const response = await askContentScript(tabs[0].id, "adapters/cpau.content.js", {
    type: "FETCH_CPAU_USAGE",
    data: { startDate, endDate },
  });

  if (!response || !response.ok) {
    throw new Error((response && response.error) || "Failed to fetch usage from CPAU.");
  }

  const adapter = new CpauAdapter();
  const records = (response.data || []).map((raw) => adapter.normalizeRecord(raw));
  const saved   = await saveRecords("cpau", adapter.storeName, records);
  return { ...saved, warning: response.warning };
}

// ---------- Amazon / Whole Foods ----------

// Amazon order history also contains Whole Foods orders; store them separately
async function saveAmazonRecords(raws) {
  const adapter = new AmazonAdapter();
  const records = raws.map((raw) => adapter.normalizeRecord(raw));
  const isWF    = (r) => (r.storeName || "").toLowerCase().includes("whole foods");
  const amazonRecords = records.filter((r) => !isWF(r));
  const wfRecords     = records.filter(isWF);
  const amazon = await saveRecords("amazon", "Amazon", amazonRecords);
  const wf     = await saveRecords("wholefoods", "Whole Foods Market", wfRecords);

  // Earlier versions filed Amazon orders under Whole Foods; drop those copies
  const orderIds = (list) => list.map((r) => r.metadata.orderId);
  await removeOrders("wholefoods", orderIds(amazonRecords));
  await removeOrders("amazon", orderIds(wfRecords));
  return { added: amazon.added + wf.added, updated: amazon.updated + wf.updated };
}

async function fetchAmazonReceipts() {
  const tabs = await chrome.tabs.query({ url: ["https://www.amazon.com/*"] });
  if (tabs.length === 0) {
    throw new Error("Please open amazon.com in a tab (while logged in) and try again.");
  }

  const response = await askContentScript(tabs[0].id, "adapters/amazon.content.js", {
    type: "FETCH_AMAZON_ORDERS",
    data: { yearsBack: 3 },
  });

  if (!response || !response.ok) {
    throw new Error((response && response.error) || "Failed to fetch orders from Amazon.");
  }

  // Save eagerly-fetched records (current year); older years arrive via AMAZON_RECORDS_BATCH
  const saved = await saveAmazonRecords(response.data || []);
  return { ...saved, backgroundFetching: response.backgroundFetching || false };
}

// ---------- CVS ----------

async function fetchCvsReceipts() {
  const tabs = await chrome.tabs.query({ url: ["https://www.cvs.com/*"] });
  if (tabs.length === 0) {
    throw new Error("Please open cvs.com in a tab (while logged in) and try again.");
  }

  // CVS's order code only loads on its order pages, so prefer a tab showing one
  const tab    = tabs.find((t) => t.url && t.url.includes("/account/order")) || tabs[0];
  const target = { tabId: tab.id };

  // The CVS script needs the page's MAIN world, where chrome.runtime messaging
  // is unavailable, so call it through executeScript and use the returned value.
  await chrome.scripting.executeScript({
    target,
    world: "MAIN",
    files: ["adapters/cvs.content.js"],
  });
  const [injection] = await chrome.scripting.executeScript({
    target,
    world: "MAIN",
    func: (monthsBack) => window.__costcurve_cvs_fetch(monthsBack),
    args: [18],
  });
  const response = injection && injection.result;

  if (!response || !response.ok) {
    throw new Error((response && response.error) || "Failed to fetch orders from CVS.");
  }

  const adapter = new CvsAdapter();
  const records = (response.data || []).map((raw) => adapter.normalizeRecord(raw));
  return saveRecords("cvs", "CVS", records);
}

// ---------- Tab listener ----------

chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab.url) {
    const adapter = getAdapterForUrl(tab.url);
    if (adapter) {
      console.log("[CostCurve] User is on " + adapter.storeName);
    }
  }
});
