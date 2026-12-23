/**
 * pge.adapter.js — Pacific Gas & Electric (pge.com)
 */

import { BaseAdapter } from "./adapter.interface.js";

export class PgeAdapter extends BaseAdapter {
  constructor() {
    super({
      storeId: "pge",
      storeName: "PG&E",
      hostPatterns: [
        "https://www.pge.com/*",
        "https://m.pge.com/*",
        "https://account.pge.com/*",
      ],
    });
  }

  /**
   * @param {object} raw  - sent by pge.content.js
   *   {
   *     billDate:    string,   // e.g. "March 2025"
   *     totalAmount: string,   // e.g. "$142.30"
   *     items: [
   *       { name: string, price: string }  // e.g. "Electric Delivery", "$68.10"
   *     ]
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
