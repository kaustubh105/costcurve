/**
 * cvs.content.js - CostCurve CVS page script
 *
 * Runs in the page's MAIN world, because it calls CVS's own webpack modules
 * (which already handle auth headers). chrome.runtime messaging does not exist
 * in that world, so this file must not use chrome.* APIs. Instead,
 * background.js injects it on refresh with chrome.scripting.executeScript and
 * calls window.__costcurve_cvs_fetch(), whose result is returned directly.
 *
 * Flow:
 *  1. api.getProfileInfo()          -> ecCardNo (shortCardNumber) + memberId array
 *  2. api.getOrderHistoryList(body) -> paginated order summaries
 *  3. api.getOrderDetails(...)      -> full item breakdown per order
 */

(function () {
  "use strict";

  // -- Webpack module access ------------------------------------------------

  var API_METHODS = ["getProfileInfo", "getOrderHistoryList", "getOrderDetails"];

  function findApiExport(mod) {
    if (!mod) return null;
    return Object.keys(mod).map(function(k) { return mod[k]; }).find(function(exp) {
      return exp && API_METHODS.every(function(name) { return typeof exp[name] === "function"; });
    }) || null;
  }

  // Module ids and export names change when CVS deploys, so find the orders
  // module by the method names in its source instead of by a fixed id.
  function getOrdersApi() {
    var chunkKeys = Object.keys(window).filter(function(k) { return k.startsWith("webpackChunk"); });
    for (var i = 0; i < chunkKeys.length; i++) {
      var req = window[chunkKeys[i]].push([[Symbol()], {}, function(r) { return r; }]);
      if (!req || !req.m) continue;
      var ids = Object.keys(req.m).filter(function(id) {
        var src = String(req.m[id]);
        return API_METHODS.every(function(name) { return src.includes(name); });
      });
      for (var j = 0; j < ids.length; j++) {
        try {
          var api = findApiExport(req(ids[j]));
          if (api) return api;
        } catch (e) {
          console.log("[CostCurve] CVS: could not load module " + ids[j] + ":", e.message);
        }
      }
    }
    return null;
  }

  async function waitForOrdersApi(timeoutMs) {
    var deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      var api = getOrdersApi();
      if (api) return api;
      await delay(1000);
    }
    return null;
  }

  // -- Helpers --------------------------------------------------------------

  function delay(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }

  function parseNum(val) {
    if (val == null) return 0;
    if (typeof val === "number") return val;
    return parseFloat(String(val).replace(/[^0-9.\-]/g, "")) || 0;
  }

  // -- Profile / auth data --------------------------------------------------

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

  // -- Fetch all order summaries (paginated) --------------------------------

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
        if (d && d.statusCode === "5204") break; // no content - done
        throw new Error("getOrderHistoryList failed: " + (d && d.statusCode));
      }

      var orders = d.orders || [];
      allOrders = allOrders.concat(orders);
      console.log("[CostCurve] CVS: page " + pageNumber + " - " + orders.length + " orders");

      isLastPage = !d.page || d.page.isLastPage === true;
      pageNumber++;
      if (!isLastPage) await delay(300);
    }

    return allOrders;
  }

  // -- Fetch full detail for one order -------------------------------------

  async function fetchOrderDetail(api, orderNumber, memberId, ecCardNo, type) {
    var orderType = (type && type[0]) || "STORE";
    var result = await api.getOrderDetails(orderNumber, memberId, ecCardNo, orderType);
    var d = result && result.data;
    if (!d || d.statusCode !== "0000") {
      throw new Error("getOrderDetails failed for " + orderNumber + ": " + (d && d.statusCode));
    }
    return d.order;
  }

  // -- Normalise items from order detail ------------------------------------

  function extractItems(order) {
    var items = [];
    var sections = [].concat(order.inStore || [], order.pickup || [], order.shipped || []);

    sections.forEach(function(section) {
      (section.fsItems || []).forEach(function(item) {
        var qty       = parseNum(item.qty) || 1;
        var lineTotal = parseNum(item.priceTotal || item.priceFinal);
        var savings   = parseNum(item.savings);
        var unitPrice = qty > 0 ? lineTotal / qty : lineTotal;

        // Append pack size to name when available (e.g. "14.00 CT" -> "(14 CT)")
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

  // -- Main fetch -----------------------------------------------------------

  async function fetchCvsOrders(monthsBack) {
    var api = await waitForOrdersApi(10000);
    if (!api) throw new Error("CVS order code not found on this page. Sign in, open https://www.cvs.com/account/order/order-history and try again.");

    var auth = await getAuthData(api);
    var ecCardNo = auth.ecCardNo;
    var memberId = auth.memberId;

    if (!ecCardNo) throw new Error("Could not retrieve CVS ExtraCare card number. Please sign in at cvs.com.");

    console.log("[CostCurve] CVS: fetching " + monthsBack + " months of orders");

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

  // -- Entry point for background.js ----------------------------------------
  // Resolves to { ok, data | error } so page errors reach the background.

  window.__costcurve_cvs_fetch = function(monthsBack) {
    return fetchCvsOrders(monthsBack)
      .then(function(records) { return { ok: true, data: records }; })
      .catch(function(err) {
        console.warn("[CostCurve] CVS fetch error:", err);
        return { ok: false, error: (err && err.message) || String(err) };
      });
  };
})();
