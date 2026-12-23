/**
 * wholefoods.adapter.js
 * Normalises raw purchase records scraped from Whole Foods / Amazon Fresh
 * order history pages.
 */

import { BaseAdapter } from "./adapter.interface.js";

export class WholeFoodsAdapter extends BaseAdapter {
  constructor() {
    super({
      storeId: "wholefoods",
      storeName: "Whole Foods",
      hostPatterns: ["https://www.wholefoodsmarket.com/*"],
    });
  }

  /**
   * @param {object} raw
   *   {
   *     orderDate: string,
   *     orderTotal: string,
   *     items: [{ name, price, qty }]
   *   }
   */
  normalizeRecord(raw) {
    const date = raw.orderDate ? new Date(raw.orderDate).toISOString() : new Date().toISOString();
    const total = parseFloat((raw.orderTotal || "0").replace(/[^0-9.]/g, "")) || 0;
    const items = (raw.items || []).map((i) => ({
      name: (i.name || "Unknown").trim(),
      price: parseFloat((i.price || "0").replace(/[^0-9.]/g, "")) || 0,
      qty: parseInt(i.qty || "1", 10) || 1,
    }));
    return { date, total, items };
  }
}
