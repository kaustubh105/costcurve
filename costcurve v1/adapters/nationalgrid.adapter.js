/**
 * nationalgrid.adapter.js — National Grid (nationalgridus.com)
 */

import { BaseAdapter } from "./adapter.interface.js";

export class NationalGridAdapter extends BaseAdapter {
  constructor() {
    super({
      storeId: "nationalgrid",
      storeName: "National Grid",
      hostPatterns: [
        "https://www.nationalgridus.com/*",
        "https://nationalgridus.com/*",
        "https://www.nationalgrid.com/*",
      ],
    });
  }

  /**
   * @param {object} raw  - sent by nationalgrid.content.js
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
