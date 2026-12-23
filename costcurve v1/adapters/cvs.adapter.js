/**
 * cvs.adapter.js
 * Normalises raw order records returned by cvs.content.js.
 *
 * Input shape (from content script):
 *   {
 *     date:      string (ISO or "YYYY-MM-DD"),
 *     total:     number | string,
 *     storeName: string,
 *     items:     [{ name, price, qty, unit, lineTotal, unitPrice }],
 *     metadata:  { orderId, storeNumber }
 *   }
 *
 * Storage convention (same as Amazon):
 *   - By-weight items (unit === "lb"): price = unitPrice ($/lb), qty = weight.
 *   - All other items: price = lineTotal, qty = 1.
 *     unitPrice is preserved on all items for tooltip display.
 */

import { BaseAdapter } from "./adapter.interface.js";
import { findTab, callPageScript } from "./site.js";

export class CvsAdapter extends BaseAdapter {
  constructor() {
    super({
      storeId: "cvs",
      storeName: "CVS",
      hostPatterns: [
        "https://www.cvs.com/*",
      ],
      contentScripts: ["adapters/cvs.content.js"],
      fetchOptions: { monthsBack: 18 },
    });
  }

  // The orders API is only reachable through CVS's own JavaScript, and that
  // code only loads on its order pages, so prefer a tab showing one.
  async fetchRaw() {
    const tab = await findTab(this.fetchPatterns, this.storeName, (t) => t.url.includes("/account/order"));
    return callPageScript(tab.id, this.contentScripts, "__costcurve_cvs_fetch", this.fetchOptions);
  }

  normalizeRecord(raw) {
    const date  = raw.date  ? new Date(raw.date).toISOString() : new Date().toISOString();
    const total = this._num(raw.total);

    const items = (raw.items || []).map((i) => {
      const lineTotal  = this._num(i.lineTotal);
      const qty        = this._num(i.qty) || 1;
      const unit       = i.unit || "each";
      const byWeight   = unit === "lb";

      // Resolve unit price: use explicit price if available, else back-calculate
      let unitPrice = this._num(i.unitPrice || i.price);
      if (unitPrice === 0 && lineTotal > 0 && qty > 0) {
        unitPrice = lineTotal / qty;
      }

      const effectiveLineTotal = lineTotal > 0 ? lineTotal : unitPrice * qty;
      return {
        name:      (i.name || "Unknown Item").trim().substring(0, 150),
        price:     byWeight ? unitPrice : effectiveLineTotal,
        qty:       byWeight ? qty : 1,
        unitPrice: unitPrice,
        unit,
      };
    });

    return {
      date,
      total,
      storeName: raw.storeName || "CVS",
      items,
      metadata: raw.metadata || {},
    };
  }

  _num(val) {
    if (val == null) return 0;
    if (typeof val === "number") return val;
    return parseFloat(String(val).replace(/[^0-9.\-]/g, "")) || 0;
  }
}
