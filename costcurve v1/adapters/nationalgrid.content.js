/**
 * nationalgrid.content.js — National Grid scraper
 * Runs on nationalgridus.com billing / account pages.
 *
 * Target pages:
 *   https://www.nationalgridus.com/...billing-history
 *
 * ── Updating selectors ──
 * National Grid's portal may render bills as a paginated table or accordion.
 * Use DevTools on your billing history page to find the correct selectors
 * and update SELECTORS below.
 */

(function () {
  "use strict";

  const SELECTORS = {
    billRow:     "[class*='bill-row'], [class*='history-row'], tr[class*='billing']",
    billDate:    "td:nth-child(1), [class*='bill-date'], [class*='date']",
    billTotal:   "td:nth-child(3), td:last-child, [class*='total'], [class*='amount']",
    chargeRow:   "[class*='charge'], [class*='line-item'], tr[class*='detail']",
    chargeName:  "td:nth-child(1), [class*='desc'], [class*='description']",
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
          storeId:   "nationalgrid",
          storeName: "National Grid",
          record:    raw,
        });
      });
      console.log(`[CostCurve] National Grid: captured ${records.length} bill(s).`);
    }
  }

  let lastUrl = location.href;
  new MutationObserver(() => {
    if (location.href !== lastUrl) { lastUrl = location.href; setTimeout(run, 1500); }
  }).observe(document.body, { childList: true, subtree: true });

  run();
})();
