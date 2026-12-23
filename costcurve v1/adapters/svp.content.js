/**
 * svp.content.js - reads bills and electric meter readings from Santa Clara's
 * "My Utilities Account" site, using the login cookies of the open tab.
 */

(function () {
  "use strict";

  const DATA = "https://mua.santaclaraca.gov/CC/connect/users/bill/data/";
  const DAY_MS = 24 * 60 * 60 * 1000;
  const LONGEST_BILL_DAYS = 45; // only matters for the oldest bill

  // The site really does put "&year=" straight after ".xml"
  async function fetchRows(file, year) {
    const res = await fetch(
      DATA + file + "&year=" + year + "&toDate=&fromDate=&sortOrder=asc?_search=false&rows=9999&page=1&sidx=id&sord=desc",
      { credentials: "include", headers: { "X-Requested-With": "XMLHttpRequest" } }
    );
    if (res.status >= 500) throw new Error("My Utilities Account error: " + res.status);
    const doc = new DOMParser().parseFromString(await res.text(), "text/xml");
    // Signed out, the site answers with its login page instead
    if (!res.ok || doc.documentElement.nodeName !== "rows") {
      throw new Error("Please sign in to My Utilities Account (mua.santaclaraca.gov), then try again.");
    }
    return [...doc.querySelectorAll("row")].map((row) => [...row.querySelectorAll("cell")].map((c) => c.textContent.trim()));
  }

  // "12-31-2026" -> "2026-12-31"
  function isoDate(text) {
    const m = String(text).match(/^(\d{2})-(\d{2})-(\d{4})$/);
    return m ? m[3] + "-" + m[1] + "-" + m[2] : null;
  }

  // "$1,234.50" -> 1234.5, "($5.00)" -> -5
  function toNumber(text) {
    const value = parseFloat(String(text).replace(/[^0-9.\-]/g, "")) || 0;
    return /^\(.*\)$/.test(text) ? -value : value;
  }

  // A bill covers the readings taken since the bill before it
  function matchReadings(bills, readings) {
    const totals = {};
    for (const [date, , amount] of bills) {
      const day = isoDate(date);
      if (day) totals[day] = (totals[day] || 0) + toNumber(amount);
    }
    const days = Object.keys(totals).sort();
    return days.map((billDate, i) => {
      const earliest = new Date(new Date(billDate) - LONGEST_BILL_DAYS * DAY_MS).toISOString().slice(0, 10);
      const after = i > 0 ? days[i - 1] : earliest;
      const covered = readings.filter((r) => {
        const day = isoDate(r[1]);
        return day && day > after && day <= billDate && /^kwh$/i.test(r[7]);
      });
      const usage = covered.reduce((sum, r) => sum + toNumber(r[6]), 0);
      return {
        billDate,
        total: Math.round(totals[billDate] * 100) / 100,
        usageKwh: covered.length > 0 ? Math.round(usage * 100) / 100 : null,
      };
    });
  }

  async function fetchBills(yearsBack) {
    const thisYear = new Date().getFullYear();
    const bills = [];
    const readings = [];
    let warning;
    for (let year = thisYear; year >= thisYear - yearsBack; year--) {
      const [yearBills, yearReadings] = await Promise.all([
        fetchRows("GetBillingHistory.xml", year),
        fetchRows("GetElectricReadingHistory.xml", year).catch((err) => {
          warning = "Electricity usage: " + err.message;
          return [];
        }),
      ]);
      bills.push(...yearBills);
      readings.push(...yearReadings);
      if (yearBills.length === 0 && year < thisYear) break; // before the account was opened
    }
    return { ok: true, data: matchReadings(bills, readings), warning };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type !== "COSTCURVE_FETCH") return;
    fetchBills(message.options.yearsBack)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true; // keep the channel open for the async reply
  });
})();
