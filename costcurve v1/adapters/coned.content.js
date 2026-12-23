/**
 * coned.content.js — Con Edison scraper
 * Runs on coned.com billing / account pages.
 *
 * Target pages:
 *   https://www.coned.com/en/accounts-billing/billing/billing-history
 *
 * ── Updating selectors ──
 * Con Edison's portal renders billing history as an accordion table.
 * Use DevTools to find the bill date, amount, and charge rows, then
 * update SELECTORS below.
 */

(function () {
  "use strict";

  const SELECTORS = {
    billRow:     ".billing-history__row, [class*='billRow'], tr[class*='bill']",
    billDate:    ".billing-history__date, [class*='billDate'], td:nth-child(1)",
    billTotal:   ".billing-history__amount, [class*='billAmount'], td:nth-child(2)",
    chargeRow:   "[class*='charge-detail'], [class*='chargeRow'], tr[class*='charge']",
    chargeName:  "td:nth-child(1), [class*='description']",
    chargePrice: "td:last-child, [class*='amount']",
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
          storeId:   "coned",
          storeName: "Con Edison",
          record:    raw,
        });
      });
      console.log(`[CostCurve] Con Edison: captured ${records.length} bill(s).`);
    }
  }

  let lastUrl = location.href;
  new MutationObserver(() => {
    if (location.href !== lastUrl) { lastUrl = location.href; setTimeout(run, 1500); }
  }).observe(document.body, { childList: true, subtree: true });

  run();
})();
