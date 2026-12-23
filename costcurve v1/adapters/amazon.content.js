/**
 * amazon.content.js — CostCurve Amazon / Whole Foods content script
 *
 * Lazy-loading strategy:
 *  1. On FETCH_AMAZON_ORDERS, immediately fetch the current year and
 *     respond with those records so the popup renders fast.
 *  2. Continue fetching older years in the background, pushing each
 *     completed year as an AMAZON_RECORDS_BATCH message to the service
 *     worker, which saves them to storage.
 */

(function () {
  "use strict";

  console.log("[CostCurve] Amazon content script loaded");

  // ── Auth ───────────────────────────────────────────────────────────────

  function isLoggedIn() {
    return document.cookie.includes("ubid-main") ||
      !!document.querySelector(".nav-line-1");
  }

  function sendAuthTokens() {
    try {
      if (!chrome.runtime || !chrome.runtime.id) { clearInterval(window.__costcurve_amazon_interval); return; }
    } catch (e) { clearInterval(window.__costcurve_amazon_interval); return; }

    if (!isLoggedIn()) return;
    try {
      chrome.runtime.sendMessage(
        { type: "AUTH_TOKENS", data: { storeId: "amazon", tokens: { loggedIn: true } } },
        function(res) { if (chrome.runtime.lastError) return; }
      );
    } catch (e) { clearInterval(window.__costcurve_amazon_interval); }
  }

  // ── Helpers ────────────────────────────────────────────────────────────

  function parsePrice(str) {
    if (!str) return 0;
    var m = String(str).match(/([\d,]+\.?\d*)/);
    return m ? parseFloat(m[1].replace(",", "")) : 0;
  }

  function parseDate(str) {
    if (!str) return new Date();
    var d = new Date(str);
    return isNaN(d.getTime()) ? new Date() : d;
  }

  function delay(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }

  // ── Order list parsing ─────────────────────────────────────────────────

  function parseOrderListHtml(html) {
    var doc = new DOMParser().parseFromString(html, "text/html");
    var cards = doc.querySelectorAll(".order-card");
    var orders = [];

    cards.forEach(function(card) {
      try {
        var spans = Array.from(card.querySelectorAll("span"));

        var dateLabelIdx = spans.findIndex(function(s) { return s.textContent.trim() === "Order placed"; });
        var dateStr = dateLabelIdx >= 0 ? (spans[dateLabelIdx + 1] || {}).textContent.trim() : null;

        var totalLabelIdx = spans.findIndex(function(s) { return s.textContent.trim() === "Total"; });
        var totalStr = totalLabelIdx >= 0 ? (spans[totalLabelIdx + 1] || {}).textContent.trim() : null;

        var orderIdEl = Array.from(card.querySelectorAll("span")).find(function(s) {
          return /\d{3}-\d{7}-\d{7}/.test(s.textContent);
        });
        var orderId = orderIdEl ? orderIdEl.textContent.trim().replace(/\s+/g, "") : null;

        var storeEl = card.querySelector(".delivery-box__primary-text");
        var storeName = storeEl ? storeEl.textContent.trim() : "Amazon";

        var detailLink = Array.from(card.querySelectorAll("a")).find(function(a) {
          return a.href && (a.href.includes("order-details") || a.href.includes("fopo/order-details"));
        });
        var detailUrl = detailLink ? detailLink.href : null;

        if (orderId && dateStr) {
          orders.push({ orderId: orderId, dateStr: dateStr, totalStr: totalStr, storeName: storeName, detailUrl: detailUrl });
        }
      } catch (e) { /* skip bad card */ }
    });

    var nextLink = doc.querySelector(".a-pagination .a-last:not(.a-disabled) a");
    var nextStartIndex = null;
    if (nextLink) {
      var m = (nextLink.href || "").match(/startIndex=(\d+)/);
      if (m) nextStartIndex = parseInt(m[1], 10);
    }

    return { orders: orders, nextStartIndex: nextStartIndex };
  }

  async function fetchOrdersForYear(year) {
    var allOrders = [];
    var startIndex = null;
    var page = 0;

    do {
      var url = "https://www.amazon.com/your-orders/orders?timeFilter=year-" + year;
      if (startIndex !== null) url += "&startIndex=" + startIndex;

      var res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error("Amazon orders list error " + res.status + " for year " + year);
      var html = await res.text();
      var result = parseOrderListHtml(html);

      allOrders = allOrders.concat(result.orders);
      startIndex = result.nextStartIndex;
      page++;

      if (startIndex !== null) await delay(300);
    } while (startIndex !== null && page < 20);

    return allOrders;
  }

  // ── Order detail parsing ───────────────────────────────────────────────

  function parseOrderDetailHtml(html, orderId) {
    var doc = new DOMParser().parseFromString(html, "text/html");

    var storeEl = Array.from(doc.querySelectorAll("span,h1,h2,h3")).find(function(el) {
      return el.textContent.includes("Whole Foods") || el.textContent.includes("Purchased at");
    });
    var storeName = storeEl ? storeEl.textContent.trim().replace(/\s+/g, " ") : "Amazon";

    var dateEl = Array.from(doc.querySelectorAll("span")).find(function(el) {
      return /\w+ \d+, \d{4}/.test(el.textContent.trim()) && el.textContent.trim().length < 40;
    });
    var dateStr = dateEl ? dateEl.textContent.trim() : null;

    var totalLabel = Array.from(doc.querySelectorAll("*")).find(function(el) {
      var t = el.textContent.trim();
      return (t === "Grand Total" || t === "Order Total") &&
        [...el.childNodes].some(function(n) { return n.nodeType === 3; });
    });
    var totalRow = totalLabel && (totalLabel.closest("tr") || totalLabel.parentElement);
    var totalEl = totalRow && (totalRow.querySelector(".a-text-right, .a-right, td:last-child, span:last-child"));
    var totalStr = totalEl ? totalEl.textContent.trim() : null;

    var allEls = Array.from(doc.querySelectorAll("*"));
    var qtyEls = allEls.filter(function(el) {
      return [...el.childNodes].some(function(n) {
        return n.nodeType === 3 && n.textContent.includes("Qty:");
      });
    });

    var items = qtyEls.map(function(qtyEl) {
      try {
        var itemSection = qtyEl.parentElement && qtyEl.parentElement.parentElement;
        var itemCard = itemSection && itemSection.parentElement;

        var nameEl = itemCard && (itemCard.querySelector("a[href]") || itemCard.querySelector("span"));
        var name = nameEl ? nameEl.textContent.trim().replace(/\s+/g, " ") : "Unknown Item";
        if (name.length > 150) name = name.substring(0, 150);

        var qtyText = qtyEl.textContent.trim().replace(/\s+/g, " ");

        // Match qty number, optionally followed by "lb" directly or via "@"
        // Handles: "Qty: 1", "Qty: 0.42 lb", "Qty: 0.73 @ $8.99/lb"
        var qtyMatch = qtyText.match(/Qty:\s*([\d.]+)\s*(lb\b)?/);
        var qty = qtyMatch ? parseFloat(qtyMatch[1]) : 1;

        // Detect by-weight from either the qty suffix OR the unit price suffix
        var hasPricePerLb = /\/lb\b/i.test(qtyText);
        var hasLbInQty   = !!(qtyMatch && qtyMatch[2]);
        var unit = (hasLbInQty || hasPricePerLb) ? "lb" : "each";

        // Extract unit price: "$X.XX each", "$X.XX/lb", or "@ $X.XX/lb"
        var unitPriceMatch = qtyText.match(/\$([\d.]+)\s*(?:each|\/lb)/i);
        var unitPrice = unitPriceMatch ? parseFloat(unitPriceMatch[1]) : 0;

        var lineAmounts = Array.from((itemSection && itemSection.querySelectorAll("*")) || [])
          .map(function(e) {
            return [...e.childNodes]
              .filter(function(n) { return n.nodeType === 3; })
              .map(function(n) { return n.textContent.trim(); })
              .join("");
          })
          .filter(function(t) { return /^\$[\d.]+$/.test(t); });
        var lineTotal = lineAmounts.length > 0
          ? parseFloat(lineAmounts[0].replace("$", ""))
          : unitPrice * qty;

        if (!name || name === "Unknown Item" || lineTotal <= 0) return null;

        return { name: name, price: unitPrice, qty: qty, unit: unit, lineTotal: lineTotal };
      } catch (e) { return null; }
    }).filter(Boolean);

    return { orderId: orderId, dateStr: dateStr, totalStr: totalStr, storeName: storeName, items: items };
  }

  async function fetchOrderDetail(orderId, detailUrl) {
    var url = detailUrl ||
      "https://www.amazon.com/gp/your-account/order-details?orderID=" + orderId;
    var res = await fetch(url, { credentials: "include" });
    if (!res.ok) throw new Error("Order detail error " + res.status + " for " + orderId);
    var html = await res.text();
    return parseOrderDetailHtml(html, orderId);
  }

  // ── Build records from order list entries + their details ──────────────

  async function buildRecordsForOrders(orders) {
    var records = [];
    for (var j = 0; j < orders.length; j++) {
      var order = orders[j];
      try {
        var detail = await fetchOrderDetail(order.orderId, order.detailUrl);
        var date = parseDate(detail.dateStr || order.dateStr);
        var total = parsePrice(detail.totalStr || order.totalStr);
        var storeName = detail.storeName || order.storeName || "Amazon";
        if (storeName.includes("Whole Foods")) storeName = "Whole Foods Market";
        else if (!storeName.includes("Amazon")) storeName = "Amazon";

        records.push({
          date: date.toISOString(),
          total: total,
          storeName: storeName,
          items: detail.items,
          metadata: { orderId: order.orderId },
        });
        await delay(250);
      } catch (e) {
        console.warn("[CostCurve] Amazon: failed detail for " + order.orderId + ":", e.message);
      }
    }
    return records;
  }

  // ── Background fetch for older years ──────────────────────────────────

  async function fetchOlderYearsInBackground(years) {
    for (var i = 0; i < years.length; i++) {
      var year = years[i];
      try {
        console.log("[CostCurve] Amazon (background): fetching year " + year + "...");
        var orders = await fetchOrdersForYear(year);
        var records = await buildRecordsForOrders(orders);

        // Guard against extension context invalidation during background work
        try {
          if (!chrome.runtime || !chrome.runtime.id) return;
        } catch (e) { return; }

        chrome.runtime.sendMessage(
          { type: "AMAZON_RECORDS_BATCH", data: { records: records, year: year } },
          function(res) { if (chrome.runtime.lastError) return; }
        );
        console.log("[CostCurve] Amazon (background): sent " + records.length + " records for " + year);

        await delay(500); // Polite pause between years
      } catch (e) {
        console.warn("[CostCurve] Amazon (background): failed year " + year + ":", e.message);
      }
    }

    // Signal that all background fetching is done
    try {
      if (!chrome.runtime || !chrome.runtime.id) return;
    } catch (e) { return; }
    chrome.runtime.sendMessage(
      { type: "AMAZON_FETCH_COMPLETE" },
      function(res) { if (chrome.runtime.lastError) return; }
    );
    console.log("[CostCurve] Amazon (background): all years complete.");
  }

  // ── Message listener ───────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener(function(message, _sender, sendResponse) {
    if (message.type === "REQUEST_AUTH_TOKENS") {
      sendResponse({ ok: true, data: { loggedIn: isLoggedIn() } });
      return true;
    }

    if (message.type === "FETCH_AMAZON_ORDERS") {
      var data = message.data || {};
      var currentYear = new Date().getFullYear();
      var yearsBack = data.yearsBack || 3;

      // Build year list: [currentYear, currentYear-1, currentYear-2, ...]
      var allYears = [];
      for (var y = currentYear; y >= currentYear - yearsBack; y--) allYears.push(y);

      var eagerYear  = allYears[0];      // fetch this now
      var lazyYears  = allYears.slice(1); // fetch these in background

      // Fetch current year eagerly, respond immediately, then kick off background fetch
      fetchOrdersForYear(eagerYear)
        .then(function(orders) { return buildRecordsForOrders(orders); })
        .then(function(records) {
          console.log("[CostCurve] Amazon: eager year " + eagerYear + " done — " + records.length + " records.");
          sendResponse({ ok: true, data: records, backgroundFetching: lazyYears.length > 0 });

          // Start background fetch for remaining years (don't await)
          if (lazyYears.length > 0) {
            fetchOlderYearsInBackground(lazyYears);
          }
        })
        .catch(function(err) {
          sendResponse({ ok: false, error: err.message });
        });

      return true; // Keep message channel open for sendResponse
    }
  });

  // ── Boot ──────────────────────────────────────────────────────────────

  function boot() {
    sendAuthTokens();
    window.__costcurve_amazon_interval = setInterval(sendAuthTokens, 30000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  window.addEventListener("popstate", function() { setTimeout(sendAuthTokens, 1000); });
})();
