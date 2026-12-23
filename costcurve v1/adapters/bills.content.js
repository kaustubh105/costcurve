/**
 * bills.content.js - shared reader for billing history pages
 *
 * Injected before a site's own content script, which calls
 * costcurveReadBills(SELECTORS) with:
 *   billRow, billDate, billTotal          one row per bill
 *   chargeRow, chargeName, chargePrice    optional line items inside a row
 */

globalThis.costcurveReadBills = function (SELECTORS) {
  "use strict";

  const text = (root, selector) => {
    const el = root.querySelector(selector);
    return el ? el.textContent.trim() : "";
  };

  // The selectors are loose, so only accept rows with a real date and amount
  const isBill = (bill) =>
    /\d{4}|\d{1,2}\/\d{1,2}\/\d{2}/.test(bill.billDate) &&
    !isNaN(new Date(bill.billDate)) &&
    /\d/.test(bill.totalAmount);

  function readBills() {
    return Array.from(document.querySelectorAll(SELECTORS.billRow)).map((row) => ({
      billDate:    text(row, SELECTORS.billDate),
      totalAmount: text(row, SELECTORS.billTotal),
      items: Array.from(row.querySelectorAll(SELECTORS.chargeRow))
        .map((charge) => ({
          name:  text(charge, SELECTORS.chargeName),
          price: text(charge, SELECTORS.chargePrice),
        }))
        .filter((item) => item.name),
    })).filter(isBill);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type !== "COSTCURVE_FETCH") return;
    const bills = readBills();
    sendResponse(bills.length > 0
      ? { ok: true, data: bills }
      : { ok: false, error: "No bills found on this page. Open your billing history and try again." });
  });
};
