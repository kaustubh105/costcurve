/**
 * target.content.js - reads online orders from Target's order API
 *
 * Uses the login cookies of the open tab, plus the public API key that Target
 * puts in every page. Neither is stored or sent to the rest of the extension.
 */

(function () {
  "use strict";

  const API = "https://api.target.com/post_orders/v1/";

  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // The page config repeats the key for each service; take the most common one
  function findApiKey() {
    const counts = {};
    for (const script of document.scripts) {
      for (const match of script.textContent.matchAll(/"apiKey\\?"\s*:\s*\\?"([0-9a-f]{40})/g)) {
        counts[match[1]] = (counts[match[1]] || 0) + 1;
      }
    }
    return Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  }

  async function get(path, apiKey) {
    const res = await fetch(API + path, { credentials: "include", headers: { "x-api-key": apiKey } });
    if (res.status === 401 || res.status === 403) {
      throw new Error("Please sign in to Target, refresh the page and try again.");
    }
    if (!res.ok) throw new Error("Target API error: " + res.status);
    return res.json();
  }

  // Target occasionally fails a detail request that works a moment later
  async function getWithRetry(path, apiKey) {
    try {
      return await get(path, apiKey);
    } catch (_) {
      await delay(1500);
      return get(path, apiKey);
    }
  }

  async function fetchOrderList(apiKey) {
    const orders = [];
    let page = 1;
    let totalPages = 1;
    while (page <= totalPages) {
      const result = await get("orders/history?page_number=" + page + "&page_size=50&order_purchase_type=ONLINE", apiKey);
      orders.push(...result.orders);
      totalPages = result.total_pages;
      page++;
    }
    return orders;
  }

  // Descriptions contain HTML entities such as &#8482;
  function decodeNames(order) {
    for (const pkg of order.packages || []) {
      for (const line of pkg.order_lines || []) {
        const doc = new DOMParser().parseFromString(line.item.description || "Unknown Item", "text/html");
        line.item.description = doc.body.textContent;
      }
    }
    return order;
  }

  async function fetchOrders() {
    const apiKey = findApiKey();
    if (!apiKey) throw new Error("Could not read this Target page. Open https://www.target.com/orders and try again.");

    const list = await fetchOrderList(apiKey);
    const orders = [];
    let next = 0;
    let missingDetails = 0;

    async function worker() {
      while (next < list.length) {
        const summary = list[next++];
        try {
          orders.push(decodeNames(await getWithRetry(summary.order_number, apiKey)));
        } catch (err) {
          console.warn("[CostCurve] Target: failed detail:", err.message);
          orders.push(decodeNames(summary)); // has the date and total, but no prices
          missingDetails++;
        }
        await delay(250);
      }
    }
    await Promise.all([worker(), worker(), worker()]);

    return {
      ok: true,
      data: orders,
      warning: missingDetails > 0 ? "Items are missing for " + missingDetails + " order(s). Refresh to try again." : undefined,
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
