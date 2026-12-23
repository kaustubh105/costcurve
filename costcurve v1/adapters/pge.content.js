/**
 * pge.content.js — Pacific Gas & Electric scraper
 * Runs on pge.com billing / account pages.
 *
 * Target pages:
 *   https://www.pge.com/en/account/billing-and-payments/...
 *   https://account.pge.com/...
 *
 * ── Updating selectors ──
 * Open DevTools on your bill history page and search for the bill date
 * and total amount elements, then update the SELECTORS object below.
 */

(function () {
  "use strict";

  const SELECTORS = {
    // Billing history table rows
    billRow:     "tr[class*='bill'], tr[class*='history'], .bill-history-row, [class*='billRow']",
    billDate:    "td:nth-child(1), [class*='bill-date'], [class*='billDate']",
    billTotal:   "td:nth-child(3), [class*='bill-amount'], [class*='billAmount'], [class*='total']",
    // Charge line items within a bill detail section
    chargeRow:   "tr[class*='charge'], [class*='chargeRow'], [class*='line-item']",
    chargeName:  "td:nth-child(1), [class*='charge-desc'], [class*='description']",
    chargePrice: "td:nth-child(2), [class*='charge-amount'], [class*='amount']",
  };

  function parseBills() {
    const rows = document.querySelectorAll(SELECTORS.billRow);
    const records = [];
    rows.forEach((row) => {
      const dateEl  = row.querySelector(SELECTORS.billDate);
      const totalEl = row.querySelector(SELECTORS.billTotal);
      if (!dateEl || !totalEl) return;

      const billDate    = dateEl.textContent.trim();
      const totalAmount = totalEl.textContent.trim();
      const items = [];

      row.querySelectorAll(SELECTORS.chargeRow).forEach((cr) => {
        const name  = cr.querySelector(SELECTORS.chargeName)?.textContent?.trim();
        const price = cr.querySelector(SELECTORS.chargePrice)?.textContent?.trim();
        if (name) items.push({ name, price: price || "0" });
      });

      records.push({ billDate, totalAmount, items });
    });
    return records;
  }

  function run() {
    const records = parseBills();
    if (records.length > 0) {
      records.forEach((raw) => {
        chrome.runtime.sendMessage({
          type:      "RECORD",
          storeId:   "pge",
          storeName: "PG&E",
          record:    raw,
        });
      });
      console.log(`[CostCurve] PG&E: captured ${records.length} bill(s).`);
    }
  }

  let lastUrl = location.href;
  new MutationObserver(() => {
    if (location.href !== lastUrl) { lastUrl = location.href; setTimeout(run, 1500); }
  }).observe(document.body, { childList: true, subtree: true });

  run();
})();
