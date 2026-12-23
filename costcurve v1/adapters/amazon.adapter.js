/**
 * amazon.adapter.js
 * Normalises raw purchase records scraped from Amazon order history
 * by amazon.content.js.
 *
 * Input shape (from content script):
 *   {
 *     date:      string (ISO),
 *     total:     number,
 *     storeName: string ("Amazon" | "Whole Foods Market"),
 *     items:     [{ name, price, qty, unit, lineTotal }],
 *     metadata:  { orderId }
 *   }
 *
 * Storage convention:
 *   - By-weight items (unit === "lb"): price = unitPrice ($/lb), qty = weight.
 *     The spending chart uses price * qty = line total (correct).
 *     The Top Items chart plots price ($/lb) so you see the price-per-pound
 *     trend, not how many pounds you happened to buy that trip.
 *   - All other items: price = line total, qty = 1.
 *     unitPrice is preserved on all items for tooltip display.
 */

import { BaseAdapter } from "./adapter.interface.js";

export class AmazonAdapter extends BaseAdapter {
  constructor() {
    super({
      storeId: "amazon",
      storeName: "Amazon",
      hostPatterns: ["https://www.amazon.com/*"],
      contentScripts: ["adapters/amazon.content.js"],
      fetchOptions: { yearsBack: 3 },
      // Amazon order history also contains Whole Foods purchases
      label: "Amazon / Whole Foods",
      storeIds: ["amazon", "wholefoods"],
    });
  }

  storeIdFor(record) {
    return record.storeName === "Whole Foods Market" ? "wholefoods" : "amazon";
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
      // from lineTotal / qty. This handles hot bar / salad bar where the
      // per-lb price may not have been parsed from the qty text.
      let unitPrice = this._num(i.price);
      if (unitPrice === 0 && lineTotal > 0 && qty > 0) {
        unitPrice = lineTotal / qty;
      }

      // By-weight: store unitPrice + real qty so price*qty = line total,
      // and the Top Items chart can plot $/lb.
      // By-count: collapse to price=lineTotal, qty=1.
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
      storeName: raw.storeName || "Amazon",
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
