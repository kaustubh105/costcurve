/**
 * background.js - CostCurve Service Worker
 */

import { addRecord }        from "./storage.js";
import { getAdapterForUrl } from "./adapters/registry.js";
import { CostcoAdapter }    from "./adapters/costco.adapter.js";
import { CpauAdapter }      from "./adapters/cpau.adapter.js";
import { AmazonAdapter }    from "./adapters/amazon.adapter.js";
import { CvsAdapter }       from "./adapters/cvs.adapter.js";

const AUTH_STORAGE_KEY = "costcurve_auth_tokens";

async function saveAuthTokens(storeId, tokens) {
  return new Promise((resolve) => {
    chrome.storage.local.get(AUTH_STORAGE_KEY, (result) => {
      const all = result[AUTH_STORAGE_KEY] || {};
      all[storeId] = tokens;
      chrome.storage.local.set({ [AUTH_STORAGE_KEY]: all }, resolve);
    });
  });
}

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

    case "AUTH_TOKENS": {
      const { storeId, tokens } = message.data;
      await saveAuthTokens(storeId, tokens);
      return { ok: true };
    }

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
      return { ok: true, ...(result || {}) };
    }

    // Batch of older-year records pushed by amazon.content.js
    case "AMAZON_RECORDS_BATCH": {
      const { records, year } = message.data || {};
      const adapter = new AmazonAdapter();
      let amazonCount = 0;
      let wfCount = 0;
      for (const raw of (records || [])) {
        const record = adapter.normalizeRecord(raw);
        const isWF = (record.storeName || "").toLowerCase().includes("whole foods");
        const sid  = isWF ? "wholefoods" : "amazon";
        const sname = isWF ? "Whole Foods Market" : (record.storeName || "Amazon");
        await addRecord(sid, sname, record);
        if (isWF) wfCount++; else amazonCount++;
      }
      console.log("[CostCurve] Amazon batch " + year + ": saved " + amazonCount + " Amazon + " + wfCount + " WF records.");
      notifyPopup({ type: "STORAGE_UPDATED", storeId: "amazon" });
      return { ok: true };
    }

    case "AMAZON_FETCH_COMPLETE": {
      console.log("[CostCurve] Amazon: all years fetched.");
      notifyPopup({ type: "AMAZON_FETCH_COMPLETE" });
      return { ok: true };
    }

    default:
      return { ok: false, error: "Unknown message type: " + message.type };
  }
}

async function fetchReceipts(storeId) {
  if (storeId === "costco")                              return fetchCostcoReceipts();
  if (storeId === "cpau")                                return fetchCpauReceipts();
  if (storeId === "amazon" || storeId === "wholefoods") return fetchAmazonReceipts();
  if (storeId === "cvs")                                 return fetchCvsReceipts();
  throw new Error("No fetch implementation for storeId: " + storeId);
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

  let response;
  try {
    response = await chrome.tabs.sendMessage(tabs[0].id, {
      type: "FETCH_COSTCO_RECEIPTS",
      data: { startDate: fmt(startDate), endDate: fmt(endDate) },
    });
  } catch (err) {
    if (err.message && err.message.includes("Receiving end does not exist")) {
      throw new Error("Costco content script not loaded. Please refresh Costco.com and try again.");
    }
    throw err;
  }

  if (!response || !response.ok) {
    throw new Error((response && response.error) || "Failed to fetch receipts from Costco.");
  }

  const adapter = new CostcoAdapter();
  let saved = 0;
  for (const raw of (response.data || [])) {
    const record = adapter.normalizeRecord(raw);
    await addRecord("costco", record.storeName || "Costco", record);
    saved++;
  }
  console.log("[CostCurve] Costco: saved " + saved + " receipts.");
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

  let response;
  try {
    response = await chrome.tabs.sendMessage(tabs[0].id, {
      type: "FETCH_CPAU_USAGE",
      data: { startDate, endDate },
    });
  } catch (err) {
    if (err.message && err.message.includes("Receiving end does not exist")) {
      throw new Error("CPAU content script not loaded. Please refresh the CPAU page and try again.");
    }
    throw err;
  }

  if (!response || !response.ok) {
    throw new Error((response && response.error) || "Failed to fetch usage from CPAU.");
  }

  const adapter = new CpauAdapter();
  let saved = 0;
  for (const raw of (response.data || [])) {
    const record    = adapter.normalizeRecord(raw);
    const utilLabel = (raw.metadata && raw.metadata.utilityType === "gas")
      ? "City of Palo Alto Utilities - Gas"
      : "City of Palo Alto Utilities - Electricity";
    await addRecord("cpau", utilLabel, record);
    saved++;
  }
  console.log("[CostCurve] CPAU: saved " + saved + " utility records.");
}

// ---------- Amazon / Whole Foods ----------

async function fetchAmazonReceipts() {
  const tabs = await chrome.tabs.query({ url: ["https://www.amazon.com/*"] });
  if (tabs.length === 0) {
    throw new Error("Please open amazon.com in a tab (while logged in) and try again.");
  }

  let response;
  try {
    response = await chrome.tabs.sendMessage(tabs[0].id, {
      type: "FETCH_AMAZON_ORDERS",
      data: { yearsBack: 3 },
    });
  } catch (err) {
    if (err.message && err.message.includes("Receiving end does not exist")) {
      throw new Error("Amazon content script not loaded. Please refresh amazon.com and try again.");
    }
    throw err;
  }

  if (!response || !response.ok) {
    throw new Error((response && response.error) || "Failed to fetch orders from Amazon.");
  }

  // Save eagerly-fetched records (current year); older years arrive via AMAZON_RECORDS_BATCH
  const adapter = new AmazonAdapter();
  let amazonCount = 0;
  let wfCount = 0;
  for (const raw of (response.data || [])) {
    const record = adapter.normalizeRecord(raw);
    const isWF   = (record.storeName || "").toLowerCase().includes("whole foods");
    const sid    = isWF ? "wholefoods" : "amazon";
    const sname  = isWF ? "Whole Foods Market" : (record.storeName || "Amazon");
    await addRecord(sid, sname, record);
    if (isWF) wfCount++; else amazonCount++;
  }
  console.log("[CostCurve] Amazon (eager): saved " + amazonCount + " Amazon + " + wfCount + " WF records.");
  return { backgroundFetching: response.backgroundFetching || false };
}

// ---------- CVS ----------

async function fetchCvsReceipts() {
  const tabs = await chrome.tabs.query({ url: ["https://www.cvs.com/*"] });
  if (tabs.length === 0) {
    throw new Error("Please open cvs.com in a tab (while logged in) and try again.");
  }

  // Inject the content script if it isn't already running in this tab
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tabs[0].id },
      files: ["adapters/cvs.content.js"],
      world: "MAIN",
    });
    // Give it a moment to register its message listener
    await new Promise(r => setTimeout(r, 500));
  } catch (_) {
    // Already injected or injection failed — proceed and let sendMessage surface the real error
  }

  let response;
  try {
    response = await chrome.tabs.sendMessage(tabs[0].id, {
      type: "FETCH_CVS_ORDERS",
      data: { monthsBack: 18 },
    });
  } catch (err) {
    if (err.message && err.message.includes("Receiving end does not exist")) {
      throw new Error("CVS content script not loaded. Please refresh cvs.com and try again.");
    }
    throw err;
  }

  if (!response || !response.ok) {
    throw new Error((response && response.error) || "Failed to fetch orders from CVS.");
  }

  const adapter = new CvsAdapter();
  let saved = 0;
  for (const raw of (response.data || [])) {
    const record = adapter.normalizeRecord(raw);
    await addRecord("cvs", record.storeName || "CVS", record);
    saved++;
  }
  console.log("[CostCurve] CVS: saved " + saved + " orders.");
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
