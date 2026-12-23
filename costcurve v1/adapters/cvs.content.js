/**
 * cvs.content.js — CostCurve CVS content script
 *
 * Uses CVS's internal webpack module 8684 (class V) which already handles
 * auth headers (x-api-key, x-new-encrypt: "Y") through the page's axios
 * interceptor — no manual header management needed.
 *
 * Flow:
 *  1. V.getProfileInfo()          → ecCardNo (shortCardNumber) + memberId array
 *  2. V.getOrderHistoryList(body) → paginated order summaries
 *  3. V.getOrderDetails(...)      → full item breakdown per order
 */

(function () {
  "use strict";

  if (window.__costcurve_cvs_loaded) return;
  window.__costcurve_cvs_loaded = true;

  console.log("[CostCurve] CVS content script loaded");

  // ── Webpack module access ────────────────────────────────────────────────

  function getOrdersApi() {
    var chunkKey = Object.keys(window).find(function(k) { return k.startsWith("webpackChunk"); });
    if (!chunkKey) { console.log("[CostCurve] CVS: no webpackChunk key found"); return null; }
    try {
      var req = window[chunkKey].push([[Symbol()], {}, function(r) { return r; }]);
      if (!req) { console.log("[CostCurve] CVS: push returned nothing"); return null; }
      var mod = req(8684);
      if (!mod) { console.log("[CostCurve] CVS: module 8684 not found"); return null; }
      if (!mod.V) { console.log("[CostCurve] CVS: module 8684 has no V export, keys:", Object.keys(mod)); return null; }
      return mod.V;
    } catch (e) {
      console.log("[CostCurve] CVS: getOrdersApi error:", e.message);
      return null;
    }
  }

  async function waitForOrdersApi(timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 15000);
    while (Date.now() < deadline) {
      var api = getOrdersApi();
      if (api && typeof api.getProfileInfo === "function") return api;
      await new Promise(function(r) { setTimeout(r, 400); });
    }
    console.log("[CostCurve] CVS: timed out waiting for webpack module 8684");
    return null;
  }

  // ── Auth check ───────────────────────────────────────────────────────────

  function isLoggedIn() {
    return document.cookie.includes("acct_login=on") ||
           document.cookie.includes("AUTH_LOGIN=");
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  function delay(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }

  function parseNum(val) {
    if (val == null) return 0;
    if (typeof val === "number") return val;
    return parseFloat(String(val).replace(/[^0-9.\-]/g, "")) || 0;
  }

  // ── Profile / auth data ──────────────────────────────────────────────────

  async function getAuthData(api) {
    var result = await api.getProfileInfo();
    if (!result || result.statusCode !== "0000") {
      throw new Error("getProfileInfo failed: " + (result && result.statusCode));
    }

    var profile    = result.data && result.data.profile;
    var linkedSSKs = (result.data && result.data.linkedSSKs) || [];

    var ecCardNo = (profile && profile.extraCareDetails && profile.extraCareDetails.shortCardNumber) || "";

    // Build memberId array exactly as CVS module 8045 does
    var memberId = [];
    if (profile && profile.rxTied === "Y") {
      var careGivers = (profile.careGivingInfo && profile.careGivingInfo.careGivers) || [];
      var careGivees = (profile.careGivingInfo && profile.careGivingInfo.careGivees) || [];
      memberId = careGivers.map(function(e) { return e.id; })
                           .concat(careGivees.map(function(e) { return e.id; }));
    }
    if (linkedSSKs.length > 0) memberId.push(linkedSSKs[0].id);

    return { ecCardNo: ecCardNo, memberId: memberId };
  }

  // ── Fetch all order summaries (paginated) ────────────────────────────────

  async function fetchAllOrderSummaries(api, ecCardNo, memberId, numberOfMonths) {
    var allOrders = [];
    var pageNumber = 1;
    var isLastPage = false;

    while (!isLastPage) {
      var body = {
        orders: {
          ecCardNo:       ecCardNo,
          memberId:       memberId,
          numberOfMonths: numberOfMonths,
          category:       [],
          status:         [],
          type:           [],
        },
        page: { number: pageNumber, totalResults: 20 },
      };

      var result = await api.getOrderHistoryList(body);
      var d = result && result.data;

      if (!d || d.statusCode !== "0000") {
        if (d && d.statusCode === "5204") break; // no content — done
        throw new Error("getOrderHistoryList failed: " + (d && d.statusCode));
      }

      var orders = d.orders || [];
      allOrders = allOrders.concat(orders);
      console.log("[CostCurve] CVS: page " + pageNumber + " — " + orders.length + " orders");

      isLastPage = !d.page || d.page.isLastPage === true;
      pageNumber++;
      if (!isLastPage) await delay(300);
    }

    return allOrders;
  }

  // ── Fetch full detail for one order ─────────────────────────────────────

  async function fetchOrderDetail(api, orderNumber, memberId, ecCardNo, type) {
    var orderType = (type && type[0]) || "STORE";
    var result = await api.getOrderDetails(orderNumber, memberId, ecCardNo, orderType);
    var d = result && result.data;
    if (!d || d.statusCode !== "0000") {
      throw new Error("getOrderDetails failed for " + orderNumber + ": " + (d && d.statusCode));
    }
    return d.order;
  }

  // ── Normalise items from order detail ────────────────────────────────────

  function extractItems(order) {
    var items = [];
    var sections = [].concat(order.inStore || [], order.pickup || [], order.shipped || []);

    sections.forEach(function(section) {
      (section.fsItems || []).forEach(function(item) {
        var qty       = parseNum(item.qty) || 1;
        var lineTotal = parseNum(item.priceTotal || item.priceFinal);
        var savings   = parseNum(item.savings);
        var unitPrice = qty > 0 ? lineTotal / qty : lineTotal;

        // Append pack size to name when available (e.g. "14.00 CT" → "(14 CT)")
        var packDesc = "";
        if (item.itemSize && item.itemSizeUOM) {
          packDesc = " (" + parseFloat(item.itemSize) + " " + item.itemSizeUOM + ")";
        }

        if (lineTotal > 0 || unitPrice > 0) {
          items.push({
            name:      ((item.name || "Unknown Item").trim() + packDesc).substring(0, 150),
            price:     unitPrice,
            qty:       qty,
            unitPrice: unitPrice,
            unit:      "each",
            lineTotal: lineTotal,
            savings:   savings,
          });
        }
      });
    });

    return items;
  }

  // ── Main fetch ───────────────────────────────────────────────────────────

  async function fetchCvsOrders(monthsBack) {
    var api = await waitForOrdersApi(20000);
    if (!api) throw new Error("CVS webpack module not available — make sure you are on a cvs.com page that has loaded.");

    var auth = await getAuthData(api);
    var ecCardNo = auth.ecCardNo;
    var memberId = auth.memberId;

    if (!ecCardNo) throw new Error("Could not retrieve CVS ExtraCare card number. Please sign in at cvs.com.");

    console.log("[CostCurve] CVS: ecCardNo=" + ecCardNo + ", months=" + monthsBack);

    var summaries = await fetchAllOrderSummaries(api, ecCardNo, memberId, monthsBack);
    console.log("[CostCurve] CVS: " + summaries.length + " order summaries");

    var records = [];

    for (var i = 0; i < summaries.length; i++) {
      var summary = summaries[i];
      try {
        var order = await fetchOrderDetail(api, summary.number, memberId, ecCardNo, summary.type);
        var cost  = order.cost || {};
        var items = extractItems(order);

        var total = parseNum(cost.total) || parseNum(summary.totalCost);

        records.push({
          date:      summary.date || new Date().toISOString(),
          total:     total,
          storeName: "CVS",
          items:     items,
          metadata: {
            orderId:   summary.number,
            orderType: (summary.type && summary.type[0]) || "STORE",
            subtotal:  parseNum(cost.subTotal),
            tax:       parseNum(cost.tax),
            savings:   parseNum(cost.savings),
          },
        });
        await delay(200);
      } catch (e) {
        console.warn("[CostCurve] CVS: failed detail for " + summary.number + ":", e.message);
        // Still record with list-level data so we don't lose the order entirely
        records.push({
          date:      summary.date || new Date().toISOString(),
          total:     parseNum(summary.totalCost),
          storeName: "CVS",
          items:     [],
          metadata:  { orderId: summary.number, orderType: (summary.type && summary.type[0]) || "STORE" },
        });
      }
    }

    console.log("[CostCurve] CVS: " + records.length + " records built.");
    return records;
  }

  // ── Auth token heartbeat ─────────────────────────────────────────────────

  function sendAuthStatus() {
    try {
      if (!chrome.runtime || !chrome.runtime.id) {
        clearInterval(window.__costcurve_cvs_interval);
        return;
      }
    } catch (e) { clearInterval(window.__costcurve_cvs_interval); return; }

    if (!isLoggedIn()) return;
    try {
      chrome.runtime.sendMessage(
        { type: "AUTH_TOKENS", data: { storeId: "cvs", tokens: { loggedIn: true } } },
        function(res) { if (chrome.runtime.lastError) return; }
      );
    } catch (e) { clearInterval(window.__costcurve_cvs_interval); }
  }

  // ── Message listener ─────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener(function(message, _sender, sendResponse) {
    if (message.type === "REQUEST_AUTH_TOKENS") {
      sendResponse({ ok: true, data: { loggedIn: isLoggedIn() } });
      return true;
    }

    if (message.type === "FETCH_CVS_ORDERS") {
      var monthsBack = (message.data && message.data.monthsBack) || 12;

      fetchCvsOrders(monthsBack)
        .then(function(records) { sendResponse({ ok: true, data: records }); })
        .catch(function(err) {
          console.error("[CostCurve] CVS fetch error:", err);
          sendResponse({ ok: false, error: err.message });
        });

      return true; // keep message channel open
    }
  });

  // ── Boot ─────────────────────────────────────────────────────────────────

  function boot() {
    sendAuthStatus();
    window.__costcurve_cvs_interval = setInterval(sendAuthStatus, 30000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  window.addEventListener("popstate", function() { setTimeout(sendAuthStatus, 1000); });
})();
