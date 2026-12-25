/**
 * popup.js - CostCurve popup controller
 *
 * Finds the adapter for the active tab, then shows the stores and charts that
 * adapter declares. Nothing here is specific to a store.
 */

import { getRecordsForStore, filterByWindow, exportJSON, clearStore } from "./storage.js";
import { ADAPTERS, getAdapterById } from "./adapters/registry.js";
import { createChart } from "./charts.js";

// -- State ------------------------------------------------------------------
let adapter      = null;
let activeWindow = null;
let charts       = [];

// -- DOM refs ---------------------------------------------------------------
const loadingEl      = document.getElementById("loading");
const storeBadge     = document.getElementById("store-badge");
const storeLabel     = document.getElementById("store-name-label");
const noStoreMsg     = document.getElementById("no-store-msg");
const filterBar      = document.getElementById("filter-bar");
const chartsSection  = document.getElementById("charts-section");
const btnRefresh     = document.getElementById("btn-refresh");
const btnClear       = document.getElementById("btn-clear");
const btnExport      = document.getElementById("btn-export");
const bgFetchPill    = document.getElementById("bg-fetch-pill");
const statusMsg      = document.getElementById("status-msg");

// -- Boot -------------------------------------------------------------------
async function init() {
  showLoading(true);

  // Ask background which store the active tab belongs to
  const { storeId } = await askBackground({ type: "GET_ADAPTER" });
  adapter = storeId ? getAdapterById(storeId) : null;

  if (!adapter) {
    showLoading(false);
    document.querySelector(".supported-list").textContent = ADAPTERS.map((a) => a.storeName).join(" \u00b7 ");
    noStoreMsg.classList.remove("hidden");
    btnRefresh.disabled = true;
    return;
  }

  storeLabel.textContent = adapter.label;
  storeBadge.classList.remove("hidden");
  btnClear.classList.remove("hidden");
  filterBar.classList.remove("hidden");
  chartsSection.classList.remove("hidden");

  charts = adapter.charts.map((definition) => createChart(definition, chartsSection, adapter.currencySymbol));
  selectWindow(adapter.defaultWindow);

  await renderCharts();
  showLoading(false);
}

// -- Rendering --------------------------------------------------------------
async function renderCharts() {
  const perStore = await Promise.all(adapter.storeIds.map(getRecordsForStore));
  const records  = filterByWindow(perStore.flat(), activeWindow);
  charts.forEach((chart) => chart.update(records));
}

function selectWindow(name) {
  activeWindow = name;
  document.querySelectorAll(".filter-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.window === name);
  });
}

// -- Event handlers ---------------------------------------------------------
document.querySelectorAll(".filter-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    selectWindow(btn.dataset.window);
    await renderCharts();
  });
});

btnRefresh.addEventListener("click", async () => {
  btnRefresh.textContent = "\u2026";
  btnRefresh.disabled = true;
  showStatus("");
  showLoading(true);

  try {
    // Ask the background to re-fetch from the live store API
    const res = await askBackground({ type: "FETCH_RECEIPTS", storeId: adapter.storeId });
    if (!res?.ok) {
      // Charts still re-render below with whatever is already stored
      showStatus(res?.error || "Refresh failed. Please try again.", true);
    } else if (res.warning) {
      showStatus("Some data could not be loaded. " + res.warning, true);
    } else {
      showStatus(res.added + " new, " + res.updated + " updated.");
    }
    // Some sites reply with recent records and send older ones as they load
    if (res?.backgroundFetching) showBgFetchPill(true);
  } catch (err) {
    showStatus("Refresh failed: " + err.message, true);
  }

  await renderCharts();
  showLoading(false);
  btnRefresh.textContent = "\u21ba";
  btnRefresh.disabled = false;
});

btnExport.addEventListener("click", async () => {
  const json = await exportJSON();
  const blob = new Blob([json], { type: "application/json" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href     = url;
  a.download = `costcurve_export_${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

btnClear.addEventListener("click", async () => {
  if (!confirm(`Clear all stored data for ${adapter.label}? This cannot be undone.`)) return;

  btnClear.disabled = true;
  showLoading(true);
  for (const storeId of adapter.storeIds) await clearStore(storeId);
  await renderCharts();
  showLoading(false);
  btnClear.disabled = false;
});

// -- Helpers ----------------------------------------------------------------
function askBackground(msg) {
  return chrome.runtime.sendMessage(msg);
}

function showStatus(text, isError = false) {
  statusMsg.textContent = text;
  statusMsg.classList.toggle("error", isError);
  statusMsg.classList.toggle("hidden", !text);
}

function showLoading(show) {
  loadingEl.classList.toggle("hidden", !show);
}


// -- Resize -----------------------------------------------------------------
const RESIZE_KEY = "costcurve_popup_width";
const resizeHandle = document.getElementById("resize-handle");

// Restore saved width
chrome.storage.local.get(RESIZE_KEY, (result) => {
  const w = result[RESIZE_KEY];
  if (w && w >= 380 && w <= 900) {
    document.documentElement.style.setProperty("--popup-width", w + "px");
    document.body.style.width = w + "px";
  }
});

// Drag to resize
resizeHandle.addEventListener("mousedown", (e) => {
  e.preventDefault();
  const startX   = e.clientX;
  const startW   = document.body.offsetWidth;

  function onMove(e) {
    const newW = Math.min(900, Math.max(380, startW + (e.clientX - startX)));
    document.body.style.width = newW + "px";
    // Resize charts responsively
    charts.forEach((chart) => chart.resize());
  }

  function onUp() {
    const finalW = document.body.offsetWidth;
    chrome.storage.local.set({ [RESIZE_KEY]: finalW });
    document.removeEventListener("mousemove", onMove);
    document.removeEventListener("mouseup", onUp);
  }

  document.addEventListener("mousemove", onMove);
  document.addEventListener("mouseup", onUp);
});

// -- Background update listener ---------------------------------------------
chrome.runtime.onMessage.addListener((message) => {
  if (!adapter || message.storeId !== adapter.fetchVia) return;
  if (message.type === "STORAGE_UPDATED") {
    renderCharts(); // silently refresh, no spinner
  }
  if (message.type === "BACKGROUND_FETCH_DONE") {
    showBgFetchPill(false);
    if (message.failed.length > 0) {
      showStatus("Could not load orders for " + message.failed.join(", ") + ". Refresh to try again.", true);
    }
    renderCharts();
  }
});

function showBgFetchPill(show) {
  if (bgFetchPill) bgFetchPill.classList.toggle("hidden", !show);
}

// -- Start ------------------------------------------------------------------
init();
