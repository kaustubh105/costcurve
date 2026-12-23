/**
 * cpau.content.js — City of Palo Alto Utilities content script
 *
 * Runs on mycpau.cityofpaloalto.org.
 * - On COSTCURVE_FETCH, calls LoadUsageAjax (electricity kWh + cost) and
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
      return { csrfToken, meterNumber };
    } catch (err) {
      console.error("[CostCurve] Error extracting CPAU tokens:", err);
      return null;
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

  // A month has one row per price tier it reached, which add up to the month.
  // Some responses also have a "TierMUsage" row, which is the month's total.
  function totalByDate(rows) {
    var totals = {};
    var isFinal = {};
    rows.forEach(function(m) {
      var key = String(m.UsageDate || m.Date || m.date || "");
      var val = parseFloat(m.UsageValue != null ? m.UsageValue : (m.Usage != null ? m.Usage : m.Amount)) || 0;
      if (!key || isFinal[key]) return;
      isFinal[key] = m.UsageType === "TierMUsage";
      totals[key]  = isFinal[key] ? val : Math.round(((totals[key] || 0) + val) * 1000) / 1000;
    });
    return totals;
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

    var usageByDate = totalByDate(usageMonthly);
    var costByDate  = totalByDate(costMonthly);

    return Object.keys(usageByDate).map(function(dateStr) {
      var date = parseCpauDate(dateStr);
      if (!date) return null;
      var kwh  = usageByDate[dateStr];
      var cost = costByDate[dateStr] || 0;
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

    var usageByDate = totalByDate(usageMonthly);
    var costByDate  = totalByDate(costMonthly);

    return Object.keys(usageByDate).map(function(dateStr) {
      var date = parseCpauDate(dateStr);
      if (!date) return null;
      var therms = usageByDate[dateStr];
      var cost   = costByDate[dateStr] || 0;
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

  async function fetchCPAUUsage(yearsBack) {
    var tokens = extractAuthTokens();
    if (!tokens) throw new Error("No auth tokens — please log in to mycpau.cityofpaloalto.org.");

    var csrfToken   = tokens.csrfToken;
    var meterNumber = tokens.meterNumber;
    var endDate     = new Date();
    var startDate   = new Date(endDate.getFullYear() - yearsBack, 0, 1);

    console.log("[CostCurve] CPAU: fetching electricity + gas data...");

    var errors = [];
    var electricResult = await fetchElectricity(csrfToken, meterNumber).catch(function(e) {
      errors.push("Electricity: " + e.message);
      return [];
    });
    var gasResult = await fetchGas(csrfToken, meterNumber).catch(function(e) {
      errors.push("Gas: " + e.message);
      return [];
    });
    if (errors.length === 2) throw new Error(errors.join(" "));

    var all = electricResult.concat(gasResult);
    var filtered = all.filter(function(r) {
      var d = new Date(r.date);
      return d >= startDate && d <= endDate;
    });

    console.log("[CostCurve] CPAU: " + filtered.length + " records in range (" + all.length + " total).");
    return { records: filtered, warning: errors[0] };
  }

  chrome.runtime.onMessage.addListener(function(message, _sender, sendResponse) {
    if (message.type === "COSTCURVE_FETCH") {
      fetchCPAUUsage(message.options.yearsBack)
        .then(function(result) { sendResponse({ ok: true, data: result.records, warning: result.warning }); })
        .catch(function(err)   { sendResponse({ ok: false, error: err.message }); });
      return true;
    }
  });
})();
