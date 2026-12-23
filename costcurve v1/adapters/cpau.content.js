/**
 * cpau.content.js — City of Palo Alto Utilities content script
 *
 * Runs on mycpau.cityofpaloalto.org.
 * - Extracts CSRF token + session cookies and sends AUTH_TOKENS to background.
 * - On FETCH_CPAU_USAGE, calls LoadUsageAjax (electricity kWh + cost) and
 *   LoadGasUsageAjax (therms + cost) using credentials:include, then returns
 *   parsed monthly records.
 */

(function () {
  "use strict";

  console.log("[CostCurve] CPAU content script loaded");

  const PORTAL = "https://mycpau.cityofpaloalto.org/Portal";

  function getCsrfToken() {
    const byId = document.getElementById("hdnCSRFToken");
    if (byId && byId.value) return byId.value;
    const byName = document.querySelector('input[name="ctl00$hdnCSRFToken"]');
    if (byName && byName.value) return byName.value;
    const generic = document.querySelector('input[name*="csrf" i], input[id*="csrf" i]');
    if (generic && generic.value) return generic.value;
    const cookieMatch = document.cookie.match(/csrftoken=([^;]+)/i);
    if (cookieMatch) return cookieMatch[1];
    const meta = document.querySelector('meta[name="csrftoken"]');
    if (meta && meta.content) return meta.content;
    return "";
  }

  function extractAuthTokens() {
    try {
      const cookies   = document.cookie;
      const csrfToken = getCsrfToken();
      if (!cookies || !cookies.trim()) {
        console.log("[CostCurve] CPAU: no cookies found — are you logged in?");
        return null;
      }
      if (!csrfToken) {
        console.log("[CostCurve] CPAU: CSRF token not found — navigate to the dashboard page.");
        return null;
      }
      let meterNumber = "";
      const meterInput = document.querySelector('input[name*="meter" i], input[id*="meter" i]');
      if (meterInput && meterInput.value) meterNumber = meterInput.value;
      if (!meterNumber) {
        const attr = document.querySelector("[data-meter-number]");
        if (attr) meterNumber = attr.getAttribute("data-meter-number") || "";
      }
      return { cookies, csrfToken, meterNumber };
    } catch (err) {
      console.error("[CostCurve] Error extracting CPAU tokens:", err);
      return null;
    }
  }

  function sendAuthTokens() {
    // Guard against extension context being invalidated after a reload
    try {
      if (!chrome.runtime || !chrome.runtime.id) {
        clearInterval(window.__costcurve_cpau_interval);
        return;
      }
    } catch (e) {
      clearInterval(window.__costcurve_cpau_interval);
      return;
    }

    const tokens = extractAuthTokens();
    if (!tokens) return;
    try {
      chrome.runtime.sendMessage(
        { type: "AUTH_TOKENS", data: { storeId: "cpau", tokens } },
        function(res) {
          if (chrome.runtime.lastError) return;
          if (res && res.ok) console.log("[CostCurve] CPAU: auth tokens sent.");
        }
      );
    } catch (e) {
      clearInterval(window.__costcurve_cpau_interval);
    }
  }

  function makeCpauHeaders(csrfToken) {
    return {
      "Content-Type": "application/json; charset=utf-8",
      "Csrftoken": csrfToken,
      "X-Requested-With": "XMLHttpRequest",
    };
  }

  function unwrapD(raw) {
    if (!raw || !raw.d) return null;
    return typeof raw.d === "string" ? JSON.parse(raw.d) : raw.d;
  }

  function extractMonthly(parsed) {
    if (Array.isArray(parsed)) return parsed;
    if (parsed && parsed.objUsageGenerationResultSetTwo) return parsed.objUsageGenerationResultSetTwo;
    if (parsed && parsed.UsageData) return parsed.UsageData;
    if (parsed && parsed.usage) return parsed.usage;
    if (parsed && parsed.data) return parsed.data;
    return [];
  }

  async function cpauPost(path, body, csrfToken) {
    const res = await fetch(PORTAL + "/" + path, {
      method: "POST",
      headers: makeCpauHeaders(csrfToken),
      credentials: "include",
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      if (res.status === 403) {
        throw new Error("CPAU session expired (403). Please refresh the page and log in again.");
      }
      throw new Error("CPAU API error " + res.status + " on " + path);
    }
    return res.json();
  }

  function parseCpauDate(str) {
    if (!str) return null;
    if (str instanceof Date) return str;
    var mdy = String(str).match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (mdy) {
      var year = parseInt(mdy[3], 10);
      if (year < 100) year += year < 50 ? 2000 : 1900;
      return new Date(year, parseInt(mdy[1], 10) - 1, parseInt(mdy[2], 10));
    }
    var my = String(str).match(/^(\d{1,2})\/(\d{4})$/);
    if (my) return new Date(parseInt(my[2], 10), parseInt(my[1], 10) - 1, 1);
    var ym = String(str).match(/^(\d{4})-(\d{2})/);
    if (ym) return new Date(parseInt(ym[1], 10), parseInt(ym[2], 10) - 1, 1);
    var d = new Date(str);
    return isNaN(d.getTime()) ? null : d;
  }

  async function fetchElectricity(csrfToken, meterNumber) {
    var common = {
      UsageOrGeneration: "1",
      Mode: "M",
      strDate: "",
      hourlyType: "",
      SeasonId: "0",
      weatherOverlay: "0",
      usageyear: "",
      MeterNumber: meterNumber || "",
      IsTier: true,
      IsTou: false,
    };

    var results = await Promise.all([
      cpauPost("dashboard.aspx/LoadUsageAjax", Object.assign({}, common, { Type: "K" }), csrfToken),
      cpauPost("dashboard.aspx/LoadUsageAjax", Object.assign({}, common, { Type: "D" }), csrfToken),
    ]);
    var usageMonthly = extractMonthly(unwrapD(results[0]));
    var costMonthly  = extractMonthly(unwrapD(results[1]));

    var costByDate = {};
    costMonthly.forEach(function(m) {
      var key = m.UsageDate || m.Date || m.date;
      var val = parseFloat(m.UsageValue != null ? m.UsageValue : (m.Amount != null ? m.Amount : 0));
      if (key) costByDate[String(key)] = val;
    });

    return usageMonthly.map(function(m) {
      var dateStr = m.UsageDate || m.Date || m.date;
      var date    = parseCpauDate(dateStr);
      if (!date) return null;
      var kwh  = parseFloat(m.UsageValue != null ? m.UsageValue : (m.Usage != null ? m.Usage : 0));
      var cost = costByDate[String(dateStr)] || 0;
      var yymm = date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
      return {
        date:  date.toISOString(),
        total: cost,
        items: [{ name: "Electricity (kWh)", price: kwh > 0 ? cost / kwh : 0, qty: kwh }],
        metadata: { utilityType: "electricity", usageKwh: kwh, costUsd: cost, unit: "kWh", period: yymm },
        _id: "cpau-elec-" + yymm,
      };
    }).filter(Boolean);
  }

  async function fetchGas(csrfToken, meterNumber) {
    var common = {
      Mode: "M",
      strDate: "",
      hourlyType: "",
      seasonId: "",
      weatherOverlay: "",
      usageyear: "",
      MeterNumber: meterNumber || "",
    };

    var results = await Promise.all([
      cpauPost("dashboard.aspx/LoadGasUsageAjax", Object.assign({}, common, { Type: "C" }), csrfToken),
      cpauPost("dashboard.aspx/LoadGasUsageAjax", Object.assign({}, common, { Type: "D" }), csrfToken),
    ]);
    var usageMonthly = extractMonthly(unwrapD(results[0]));
    var costMonthly  = extractMonthly(unwrapD(results[1]));

    var costByDate = {};
    costMonthly.forEach(function(m) {
      var key = m.UsageDate || m.Date || m.date;
      var val = parseFloat(m.UsageValue != null ? m.UsageValue : (m.Amount != null ? m.Amount : 0));
      if (key) costByDate[String(key)] = val;
    });

    return usageMonthly.map(function(m) {
      var dateStr = m.UsageDate || m.Date || m.date;
      var date    = parseCpauDate(dateStr);
      if (!date) return null;
      var therms = parseFloat(m.UsageValue != null ? m.UsageValue : (m.Usage != null ? m.Usage : 0));
      var cost   = costByDate[String(dateStr)] || 0;
      var yymm   = date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
      return {
        date:  date.toISOString(),
        total: cost,
        items: [{ name: "Gas (Therms)", price: therms > 0 ? cost / therms : 0, qty: therms }],
        metadata: { utilityType: "gas", usageTherms: therms, costUsd: cost, unit: "Therms", period: yymm },
        _id: "cpau-gas-" + yymm,
      };
    }).filter(Boolean);
  }

  async function fetchCPAUUsage(startDateStr, endDateStr) {
    var tokens = extractAuthTokens();
    if (!tokens) throw new Error("No auth tokens — please log in to mycpau.cityofpaloalto.org.");

    var csrfToken   = tokens.csrfToken;
    var meterNumber = tokens.meterNumber;
    var startDate   = new Date(startDateStr);
    var endDate     = new Date(endDateStr);

    console.log("[CostCurve] CPAU: fetching electricity + gas data...");

    var electricResult = await fetchElectricity(csrfToken, meterNumber).catch(function(e) {
      console.warn("[CostCurve] CPAU electricity fetch failed:", e);
      return [];
    });
    var gasResult = await fetchGas(csrfToken, meterNumber).catch(function(e) {
      console.warn("[CostCurve] CPAU gas fetch failed:", e);
      return [];
    });

    var all = electricResult.concat(gasResult);
    var filtered = all.filter(function(r) {
      var d = new Date(r.date);
      return d >= startDate && d <= endDate;
    });

    console.log("[CostCurve] CPAU: " + filtered.length + " records in range (" + all.length + " total).");
    return filtered;
  }

  chrome.runtime.onMessage.addListener(function(message, _sender, sendResponse) {
    if (message.type === "REQUEST_AUTH_TOKENS") {
      sendResponse({ ok: true, data: extractAuthTokens() });
      return true;
    }
    if (message.type === "FETCH_CPAU_USAGE") {
      var data = message.data || {};
      fetchCPAUUsage(data.startDate, data.endDate)
        .then(function(result) { sendResponse({ ok: true, data: result }); })
        .catch(function(err)   { sendResponse({ ok: false, error: err.message }); });
      return true;
    }
  });

  function boot() {
    sendAuthTokens();
    window.__costcurve_cpau_interval = setInterval(sendAuthTokens, 30000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  window.addEventListener("popstate", function() { setTimeout(sendAuthTokens, 1000); });

  var observer = new MutationObserver(function() {
    if (getCsrfToken()) {
      sendAuthTokens();
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true });
  setTimeout(function() { observer.disconnect(); }, 10000);
})();
