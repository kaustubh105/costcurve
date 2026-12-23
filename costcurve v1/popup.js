/**
 * popup.js — CostCurve popup controller
 *
 * Responsibilities:
 *  • Ask background.js which store matches the active tab.
 *  • Load + filter records from storage.js.
 *  • Render the spending-trend and top-items charts with Chart.js.
 *  • Handle time-window filter, refresh, and JSON export buttons.
 */

import { getRecordsForStore, filterByWindow, getTopItems, exportJSON, clearStore } from "./storage.js";

// ── State ──────────────────────────────────────────────────────────────────
let currentStoreId        = null;
let currentStoreName      = null;
let activeWindow          = "1M";
let topN                  = 10;
let spendingChart         = null;
let itemsChart            = null;
let amazonBackgroundFetch = false; // true while older years are still loading

// ── DOM refs ───────────────────────────────────────────────────────────────
const loadingEl      = document.getElementById("loading");
const storeBadge     = document.getElementById("store-badge");
const storeLabel     = document.getElementById("store-name-label");
const noStoreMsg     = document.getElementById("no-store-msg");
const filterBar      = document.getElementById("filter-bar");
const chartsSection  = document.getElementById("charts-section");
const spendingCanvas = document.getElementById("chart-spending");
const itemsCanvas    = document.getElementById("chart-items");
const emptySpending  = document.getElementById("empty-spending");
const emptyItems     = document.getElementById("empty-items");
const spendingTotal  = document.getElementById("spending-total");
const topNSelect     = document.getElementById("top-n");
const btnRefresh     = document.getElementById("btn-refresh");
const btnClear       = document.getElementById("btn-clear");
const btnExport      = document.getElementById("btn-export");
const bgFetchPill    = document.getElementById("bg-fetch-pill");
const statusMsg      = document.getElementById("status-msg");

// ── Boot ───────────────────────────────────────────────────────────────────
async function init() {
  showLoading(true);

  // Ask background which store the active tab belongs to
  const { storeId, storeName } = await askBackground({ type: "GET_ADAPTER" });

  if (!storeId) {
    showLoading(false);
    noStoreMsg.classList.remove("hidden");
    btnRefresh.disabled = true;
    return;
  }

  currentStoreId   = storeId;
  currentStoreName = storeName;

  // Amazon tab shows both Amazon and Whole Foods orders
  storeLabel.textContent = storeId === "amazon" ? "Amazon / Whole Foods" : storeName;
  storeBadge.classList.remove("hidden");
  btnClear.classList.remove("hidden");
  filterBar.classList.remove("hidden");
  chartsSection.classList.remove("hidden");

  await renderCharts();
  showLoading(false);
}

// ── Rendering ──────────────────────────────────────────────────────────────
async function renderCharts() {
  // When on Amazon, also include Whole Foods orders (both come from amazon.content.js)
  let allRecords = await getRecordsForStore(currentStoreId);
  if (currentStoreId === "amazon") {
    const wfRecords = await getRecordsForStore("wholefoods");
    allRecords = allRecords.concat(wfRecords);
  }
  const filteredRecords = filterByWindow(allRecords, activeWindow);

  renderSpendingChart(filteredRecords);
  renderItemsChart(filteredRecords);
}

function renderSpendingChart(records) {
  if (spendingChart) { spendingChart.destroy(); spendingChart = null; }

  if (records.length === 0) {
    emptySpending.classList.remove("hidden");
    spendingCanvas.classList.add("hidden");
    spendingTotal.textContent = "";
    return;
  }

  emptySpending.classList.add("hidden");
  spendingCanvas.classList.remove("hidden");

  // Aggregate by date (group same-day totals)
  const byDate = {};
  for (const r of records) {
    const day = r.date.slice(0, 10); // YYYY-MM-DD
    byDate[day] = (byDate[day] || 0) + r.total;
  }
  const labels = Object.keys(byDate).sort();
  const values = labels.map((d) => byDate[d]);

  const total = values.reduce((s, v) => s + v, 0);
  spendingTotal.textContent = `Total: $${total.toFixed(2)}`;

  spendingChart = new Chart(spendingCanvas, {
    type: "line",
    data: {
      labels,
      datasets: [{
        label: "Spend ($)",
        data: values,
        fill: true,
        tension: 0.35,
        pointRadius: values.length < 30 ? 3 : 0,
        pointHoverRadius: 5,
        borderColor: "#6c8cff",
        backgroundColor: "rgba(108, 140, 255, 0.12)",
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      interaction: { mode: "nearest", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => ` $${ctx.parsed.y.toFixed(2)}`,
          },
        },
      },
      scales: {
        x: {
          ticks: { color: "#8891a8", maxTicksLimit: 8, font: { size: 11 } },
          grid:  { color: "#2d3148" },
        },
        y: {
          ticks: {
            color: "#8891a8",
            font: { size: 11 },
            callback: (v) => `$${v}`,
          },
          grid: { color: "#2d3148" },
          beginAtZero: true,
        },
      },
    },
  });
}

function renderItemsChart(records) {
  if (itemsChart) { itemsChart.destroy(); itemsChart = null; }

  const topItems = getTopItems(records, topN);

  if (topItems.length === 0) {
    emptyItems.classList.remove("hidden");
    itemsCanvas.classList.add("hidden");
    return;
  }

  emptyItems.classList.add("hidden");
  itemsCanvas.classList.remove("hidden");

  // Each top item gets a line: date vs price-per-purchase
  const allDates = [...new Set(
    topItems.flatMap((item) => item.dataPoints.map((p) => p.date.slice(0, 10)))
  )].sort();

  const palette = [
    "#6c8cff","#ff6c8c","#6cffc8","#ffc66c","#c86cff",
    "#6ce0ff","#ff9a6c","#a8ff6c","#ff6cf0","#6cffe4",
    "#ffde6c","#6c9fff","#ff6c6c","#6cffa8","#de6cff",
  ];

  const datasets = topItems.map((item, i) => {
    // Build a sparse point map keyed by date
    const priceByDate = {};
    item.dataPoints.forEach((p) => {
      const day = p.date.slice(0, 10);
      priceByDate[day] = p.price; // last price wins if same day
    });
    const dataValues = allDates.map((d) => priceByDate[d] ?? null);
    const dpByDate = {};
    item.dataPoints.forEach((p) => { dpByDate[p.date.slice(0, 10)] = p; });
    return {
      label: item.name,
      data: dataValues,
      _dataPoints: allDates.map((d) => dpByDate[d] || null),
      spanGaps: true,
      tension: 0.3,
      pointRadius: 3,
      pointHoverRadius: 5,
      borderColor: palette[i % palette.length],
      backgroundColor: "transparent",
      borderWidth: 1.8,
    };
  });

  itemsChart = new Chart(itemsCanvas, {
    type: "line",
    data: { labels: allDates, datasets },
    options: {
      responsive: true,
      interaction: { mode: "nearest", intersect: false },
      plugins: {
        legend: {
          display: true,
          position: "bottom",
          labels: {
            color: "#8891a8",
            font: { size: 11 },
            boxWidth: 12,
            padding: 12,
          },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              if (ctx.parsed.y == null) return null;
              const dp  = ctx.dataset._dataPoints && ctx.dataset._dataPoints[ctx.dataIndex];
              const val = ctx.parsed.y.toFixed(2);
              if (!dp) return ` ${ctx.dataset.label}: $${val}`;

              if (dp.unit === "lb") {
                // $/lb item: show unit price + how much was bought + line total
                const suffix = (dp.qty && dp.lineTotal)
                  ? ` (${dp.qty.toFixed(2)} lb = $${dp.lineTotal.toFixed(2)})`
                  : "";
                return ` ${ctx.dataset.label}: $${val}/lb${suffix}`;
              }

              if (dp.qty && dp.qty > 1 && dp.lineTotal) {
                // Multi-unit item: show unit price × qty = line total
                return ` ${ctx.dataset.label}: $${val} × ${dp.qty} = $${dp.lineTotal.toFixed(2)}`;
              }

              // Standard single item
              return ` ${ctx.dataset.label}: $${val}`;
            },
          },
        },
      },
      scales: {
        x: {
          ticks: { color: "#8891a8", maxTicksLimit: 8, font: { size: 11 } },
          grid:  { color: "#2d3148" },
        },
        y: {
          ticks: {
            color: "#8891a8",
            font: { size: 11 },
            callback: (v) => `$${v}`,
          },
          grid: { color: "#2d3148" },
          beginAtZero: false,
        },
      },
    },
  });
}

// ── Event handlers ─────────────────────────────────────────────────────────
document.querySelectorAll(".filter-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    document.querySelector(".filter-btn.active")?.classList.remove("active");
    btn.classList.add("active");
    activeWindow = btn.dataset.window;
    await renderCharts();
  });
});

topNSelect.addEventListener("change", async () => {
  topN = parseInt(topNSelect.value, 10);
  await renderCharts();
});

btnRefresh.addEventListener("click", async () => {
  btnRefresh.textContent = "…";
  btnRefresh.disabled = true;
  showStatus("");
  showLoading(true);

  try {
    // Ask the background to re-fetch from the live store API
    const res = await askBackground({ type: "FETCH_RECEIPTS", storeId: currentStoreId });
    if (!res?.ok) {
      // Charts still re-render below with whatever is already stored
      showStatus(res?.error || "Refresh failed. Please try again.", true);
    } else if (res.warning) {
      showStatus("Some data could not be loaded. " + res.warning, true);
    } else {
      showStatus(res.added + " new, " + res.updated + " updated.");
    }
    // Amazon returns current year immediately; older years stream in via AMAZON_RECORDS_BATCH
    if (currentStoreId === "amazon" && res?.backgroundFetching) {
      amazonBackgroundFetch = true;
      showBgFetchPill(true);
    }
  } catch (err) {
    showStatus("Refresh failed: " + err.message, true);
  }

  await renderCharts();
  showLoading(false);
  btnRefresh.textContent = "↺";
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
  if (!currentStoreId) return;
  const label = currentStoreId === "amazon" ? "Amazon & Whole Foods" : currentStoreName;
  if (!confirm(`Clear all stored data for ${label}? This cannot be undone.`)) return;

  btnClear.disabled = true;
  showLoading(true);
  // Clear the primary store and, for Amazon, also Whole Foods
  await clearStore(currentStoreId);
  if (currentStoreId === "amazon") await clearStore("wholefoods");
  await renderCharts();
  showLoading(false);
  btnClear.disabled = false;
});

// ── Helpers ────────────────────────────────────────────────────────────────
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


// ── Resize ─────────────────────────────────────────────────────────────────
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
    if (spendingChart) spendingChart.resize();
    if (itemsChart)    itemsChart.resize();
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

// ── Background update listener ─────────────────────────────────────────────
// Re-render charts when amazon.content.js pushes a new batch of older records
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "STORAGE_UPDATED" && currentStoreId === "amazon") {
    renderCharts(); // silently refresh — no spinner
  }
  if (message.type === "AMAZON_FETCH_COMPLETE") {
    amazonBackgroundFetch = false;
    showBgFetchPill(false);
    if (message.failedYears?.length) {
      showStatus("Could not load Amazon orders for " + message.failedYears.join(", ") + ". Refresh to try again.", true);
    }
    renderCharts();
  }
});

function showBgFetchPill(show) {
  if (bgFetchPill) bgFetchPill.classList.toggle("hidden", !show);
}

// ── Start ──────────────────────────────────────────────────────────────────
init();
