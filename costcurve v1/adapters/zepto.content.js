/**
 * zepto.content.js - reads orders from Zepto's own order pages
 *
 * Zepto's order API only answers requests signed by its own page, so this does
 * not call it. It opens the order list, then each order, in an invisible frame
 * and reads what Zepto shows there. The newest orders are returned at once and
 * older ones are sent in batches while the tab stays open.
 *
 * The frame must be inside the visible area: Zepto loads the rest of a page
 * only when it scrolls into view, which never happens in a background tab.
 */

(function () {
  "use strict";

  const LIST_PATH  = "/account/orders";
  const FIRST      = 12; // orders fetched before replying
  const BATCH      = 12; // orders per later message
  const PARALLEL   = 3;
  const TIMEOUT_MS = 15000;

  let latestRun = 0; // a new refresh stops the previous one

  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const text  = (el) => (el ? el.textContent.trim() : "");

  // "\u20b91,234.50" -> 1234.5
  const amount = (s) => {
    const match = s.match(/\u20b9\s*([\d,]+(?:\.\d+)?)/);
    return match ? parseFloat(match[1].replace(/,/g, "")) : null;
  };

  // Open one of Zepto's pages out of sight and call read(document) until it
  // returns something. Scrolls down each time so the whole page loads.
  async function readPage(path, read) {
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;left:0;top:0;width:1200px;height:900px;border:0;opacity:0;pointer-events:none";
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.src = path;
    document.body.append(frame);
    try {
      const deadline = Date.now() + TIMEOUT_MS;
      while (Date.now() < deadline) {
        await delay(250);
        const doc = frame.contentDocument;
        if (!doc || !doc.body || doc.location.href === "about:blank") continue;
        const result = await read(doc);
        if (result) return result;
        frame.contentWindow.scrollTo(0, doc.documentElement.scrollHeight);
      }
      return null;
    } finally {
      frame.remove();
    }
  }

  // "Placed at 5th Mar 2024, 09:15 pm" -> "2024-03-05"
  function parseDay(s) {
    const match = s.match(/Placed at (\d{1,2})[a-z]* ([a-z]{3})[a-z]* (\d{4})/i);
    if (!match) return null;
    const month = "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(match[2].toLowerCase()) / 3 + 1;
    return match[3] + "-" + String(month).padStart(2, "0") + "-" + match[1].padStart(2, "0");
  }

  function readCards(doc) {
    return [...doc.querySelectorAll('[data-testid="order-card"]')].map((card) => {
      const path = card.querySelector('a[href^="/order/"]').getAttribute("href");
      const all  = text(card);
      return {
        id: path.match(/^\/order\/([^/?]+)/)[1],
        path,
        delivered: /\bdelivered\b/i.test(all),
        day: parseDay(all),
        total: amount(all),
      };
    });
  }

  async function fetchOrderList() {
    const orders = await readPage(LIST_PATH, async (doc) => {
      if (/please log ?in/i.test(doc.body.innerText)) {
        throw new Error("Please log in to Zepto, refresh the page and try again.");
      }
      const found = new Map();
      // Keep scrolling until no more orders appear
      for (let quiet = 0; quiet < 6; quiet++) {
        for (const order of readCards(doc)) {
          if (!found.has(order.id)) { found.set(order.id, order); quiet = 0; }
        }
        if (found.size === 0) return null;
        doc.defaultView.scrollTo(0, doc.documentElement.scrollHeight);
        await delay(250);
      }
      return [...found.values()];
    });
    if (!orders) throw new Error("Could not find any orders on Zepto. Open your orders page and try again.");
    if (orders.some((o) => !o.day || o.total == null)) {
      throw new Error("Could not read Zepto's order list. The site may have changed.");
    }
    return orders.filter((o) => o.delivered);
  }

  // The bill comes after the items, so once it is there the items are complete.
  // innerText, because textContent includes the page's scripts.
  function readItems(doc) {
    if (!/Bill Summary/i.test(doc.body.innerText)) return null;
    const items = [...doc.querySelectorAll('[data-testid="order-item-tile"]')].map((tile) => ({
      name:      text(tile.querySelector('[class*="item-tile__title"]')),
      size:      text(tile.querySelector('[class*="item-tile__separator-dot"]')),
      quantity:  parseInt(text(tile.querySelector('[class*="item-tile__available-quantity"]')), 10),
      lineTotal: amount(text(tile.querySelector('[class*="item-tile__price"]:not([class*="price-container"])'))),
    }));
    const complete = items.length > 0 && items.every((i) => i.name && i.quantity > 0 && i.lineTotal != null);
    return complete ? items : null;
  }

  // Adds items to each order. Orders that fail keep their date and total.
  async function addItems(orders, isCurrent) {
    const queue = [...orders];
    async function worker() {
      while (queue.length > 0 && isCurrent()) {
        const order = queue.shift();
        order.items = await readPage(order.path, readItems) || await readPage(order.path, readItems);
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    return orders.filter((o) => !o.items);
  }

  // Nothing scrolls into view in a hidden tab, so wait until it is shown again
  async function untilVisible() {
    while (document.hidden) await delay(1000);
  }

  async function sendOlder(orders, isCurrent) {
    const failed = [];
    for (let i = 0; i < orders.length; i += BATCH) {
      await untilVisible();
      const batch   = orders.slice(i, i + BATCH);
      const missing = await addItems(batch, isCurrent);
      if (!isCurrent()) return;
      failed.push(...missing.map((o) => o.day));
      await chrome.runtime.sendMessage({ type: "RECORDS_BATCH", storeId: "zepto", records: batch });
    }
    await chrome.runtime.sendMessage({ type: "FETCH_COMPLETE", storeId: "zepto", failed });
  }

  async function fetchOrders() {
    const run       = ++latestRun;
    const isCurrent = () => run === latestRun;

    const orders  = await fetchOrderList();
    const newest  = orders.slice(0, FIRST);
    const older   = orders.slice(FIRST);
    const missing = await addItems(newest, isCurrent);
    if (older.length > 0) {
      sendOlder(older, isCurrent).catch((err) => console.warn("[CostCurve] Zepto: older orders stopped:", err.message));
    }
    return {
      ok: true,
      data: newest,
      backgroundFetching: older.length > 0,
      warning: missing.length > 0 ? "Items are missing for " + missing.length + " order(s). Refresh to try again." : undefined,
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type !== "COSTCURVE_FETCH") return;
    fetchOrders()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true; // keep the channel open for the async reply
  });
})();
