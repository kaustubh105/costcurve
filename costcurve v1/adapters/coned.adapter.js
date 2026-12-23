/**
 * coned.adapter.js — Consolidated Edison / Con Edison (coned.com)
 */

import { BaseAdapter } from "./adapter.interface.js";

export class ConedAdapter extends BaseAdapter {
  constructor() {
    super({
      storeId: "coned",
      storeName: "Con Edison",
      hostPatterns: [
        "https://www.coned.com/*",
        "https://coned.com/*",
        "https://www.cenhud.com/*",
      ],
    });
  }

  /**
   * @param {object} raw  - sent by coned.content.js
   *   {
   *     billDate:    string,
   *     totalAmount: string,
   *     items: [{ name, price }]
   *   }
   */
  normalizeRecord(raw) {
    const date  = raw.billDate ? new Date(raw.billDate).toISOString() : new Date().toISOString();
    const total = parseFloat((raw.totalAmount || "0").replace(/[^0-9.]/g, "")) || 0;
    const items = (raw.items || []).map((i) => ({
      name:  (i.name  || "Charge").trim(),
      price: parseFloat((i.price || "0").replace(/[^0-9.]/g, "")) || 0,
      qty:   1,
    }));
    return { date, total, items };
  }
}
