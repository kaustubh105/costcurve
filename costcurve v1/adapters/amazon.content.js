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

  // ── Helpers ────────────────────────────────────────────────────────────

  function parsePrice(str) {
    if (!str) return 0;
    var m = String(str).match(/([\d,]+\.?\d*)/);
    return m ? parseFloat(m[1].replace(/,/g, "")) : 0;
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
    var nextUrl = nextLink ? new URL(nextLink.getAttribute("href"), "https://www.amazon.com").href : null;

    return { orders: orders, nextUrl: nextUrl };
  }

  async function fetchOrdersForYear(year) {
    var allOrders = [];
    var url = "https://www.amazon.com/your-orders/orders?timeFilter=year-" + year;
    var seenUrls = {};

    while (url && !seenUrls[url]) {
      seenUrls[url] = true;
      var res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error("Amazon orders list error " + res.status + " for year " + year);
      var html = await res.text();
      // Signed out, Amazon answers with its sign-in page instead of an error
      if (/\/ap\/signin/.test(res.url) || /<form[^>]+name="signIn"/.test(html)) {
        throw new Error("Please sign in to Amazon, then try again.");
      }
      var result = parseOrderListHtml(html);

      allOrders = allOrders.concat(result.orders);
      url = result.nextUrl;
      if (url) await delay(300);
    }

    return allOrders;
  }

  // ── Order detail parsing ───────────────────────────────────────────────

  function parseOrderDetailHtml(html, orderId) {
    var doc = new DOMParser().parseFromString(html, "text/html");

    // The site menu mentions Whole Foods on every page, so match the order's own heading
    var isWholeFoods = Array.from(doc.querySelectorAll("h1,h2,h3,h4,span")).some(function(el) {
      return /^\s*Purchased at Whole Foods/.test(el.textContent);
    });

    var totalLabel = Array.from(doc.querySelectorAll("span,td,div")).find(function(el) {
      return /^(Grand|Order) Total:?$/.test(el.textContent.trim());
    });
    var totalRow = totalLabel && totalLabel.closest("tr, .od-line-item-row, .a-row");
    var totalMatch = totalRow && totalRow.textContent.match(/\$[\d,]+\.\d{2}/);

    return {
      orderId: orderId,
      totalStr: totalMatch ? totalMatch[0] : null,
      storeName: isWholeFoods ? "Whole Foods Market" : "Amazon",
      items: parseShippedItems(doc).concat(parseInStoreItems(doc)),
    };
  }

  // Regular Amazon orders: each part of an item is tagged with data-component
  function parseShippedItems(doc) {
    return Array.from(doc.querySelectorAll('[data-component="itemTitle"]')).map(function(titleEl) {
      var row = titleEl.closest(".a-fixed-left-grid") || titleEl.closest('[data-component="purchasedItems"]');
      var name = titleEl.textContent.trim().replace(/\s+/g, " ").substring(0, 150);
      if (!row || !name) return null;

      var priceEl = row.querySelector('[data-component="unitPrice"]');
      var priceMatch = priceEl && priceEl.textContent.match(/\$([\d,]+\.\d{2})/);
      var price = priceMatch ? parsePrice(priceMatch[1]) : 0;
      if (price <= 0) return null;

      // Quantity is only shown when it is more than one
      var qtyEl = row.querySelector('.od-item-view-qty, [data-component="quantity"]');
      var qtyMatch = qtyEl && qtyEl.textContent.match(/\d+/);
      var qty = qtyMatch ? parseInt(qtyMatch[0], 10) : 1;

      return { name: name, price: price, qty: qty, unit: "each", lineTotal: price * qty };
    }).filter(Boolean);
  }

  // Whole Foods in-store orders: "Qty: 1", "Qty: 0.42 lb", "Qty: 0.73 @ $8.99/lb"
  function parseInStoreItems(doc) {
    var allEls = Array.from(doc.querySelectorAll("*"));
    var qtyEls = allEls.filter(function(el) {
      return [...el.childNodes].some(function(n) {
        return n.nodeType === 3 && n.textContent.includes("Qty:");
      });
    });

    return qtyEls.map(function(qtyEl) {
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
    var next = 0;

    async function worker() {
      while (next < orders.length) {
        var order = orders[next++];
        try {
          var detail = await fetchOrderDetail(order.orderId, order.detailUrl);
          records.push({
            date: parseDate(order.dateStr).toISOString(),
            total: parsePrice(detail.totalStr || order.totalStr),
            storeName: detail.storeName,
            items: detail.items,
            metadata: { orderId: order.orderId },
          });
        } catch (e) {
          console.warn("[CostCurve] Amazon: failed detail for " + order.orderId + ":", e.message);
        }
        await delay(250);
      }
    }

    await Promise.all([worker(), worker(), worker()]);
    return records;
  }

  // ── Background fetch for older years ──────────────────────────────────

  async function fetchOlderYearsInBackground(years) {
    var failedYears = [];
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
        failedYears.push(year);
        console.warn("[CostCurve] Amazon (background): failed year " + year + ":", e.message);
      }
    }

    // Signal that all background fetching is done
    try {
      if (!chrome.runtime || !chrome.runtime.id) return;
    } catch (e) { return; }
    chrome.runtime.sendMessage(
      { type: "AMAZON_FETCH_COMPLETE", data: { failedYears: failedYears } },
      function(res) { if (chrome.runtime.lastError) return; }
    );
    console.log("[CostCurve] Amazon (background): all years complete.");
  }

  // ── Message listener ───────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener(function(message, _sender, sendResponse) {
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
})();
