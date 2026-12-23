/**
 * wholefoods.content.js
 * Runs on wholefoodsmarket.com pages.
 * Scrapes order/delivery history and reports records to background.js.
 */

(function () {
  "use strict";

  const SELECTORS = {
    orderCard:  "[class*='order'], [class*='Order'], .delivery-card",
    orderDate:  "[class*='date'], [class*='Date'], time",
    orderTotal: "[class*='total'], [class*='Total'], [class*='amount']",
    lineItem:   "[class*='item'], [class*='Item'], li[class*='product']",
    itemName:   "[class*='name'], [class*='Name'], [class*='title'], h3, h4",
    itemPrice:  "[class*='price'], [class*='Price']",
    itemQty:    "[class*='qty'], [class*='quantity']",
  };

  function parseOrders() {
    const cards = document.querySelectorAll(SELECTORS.orderCard);
    const records = [];
    cards.forEach((card) => {
      const dateEl  = card.querySelector(SELECTORS.orderDate);
      const totalEl = card.querySelector(SELECTORS.orderTotal);
      if (!dateEl && !totalEl) return;

      const orderDate  = dateEl?.textContent?.trim() || new Date().toDateString();
      const orderTotal = totalEl?.textContent?.trim() || "0";
      const items = [];

      card.querySelectorAll(SELECTORS.lineItem).forEach((row) => {
        const name  = row.querySelector(SELECTORS.itemName)?.textContent?.trim();
        const price = row.querySelector(SELECTORS.itemPrice)?.textContent?.trim();
        const qty   = row.querySelector(SELECTORS.itemQty)?.textContent?.trim();
        if (name) items.push({ name, price: price || "0", qty: qty || "1" });
      });

      records.push({ orderDate, orderTotal, items });
    });
    return records;
  }

  function run() {
    const records = parseOrders();
    if (records.length > 0) {
      records.forEach((raw) => {
        chrome.runtime.sendMessage({
          type: "RECORD",
          storeId: "wholefoods",
          storeName: "Whole Foods",
          record: raw,
        });
      });
      console.log(`[CostCurve] Whole Foods: captured ${records.length} order(s).`);
    }
  }

  let lastUrl = location.href;
  const observer = new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      setTimeout(run, 1500);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  run();
})();
