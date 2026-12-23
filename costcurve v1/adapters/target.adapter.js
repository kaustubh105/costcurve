/**
 * target.adapter.js - Target online orders
 *
 * normalizeRecord takes an order from Target's order detail API, or the
 * shorter version from the order list if its details could not be loaded.
 */

import { BaseAdapter } from "./adapter.interface.js";

export class TargetAdapter extends BaseAdapter {
  constructor() {
    super({
      storeId: "target",
      storeName: "Target",
      hostPatterns: ["https://www.target.com/*"],
      contentScripts: ["adapters/target.content.js"],
    });
  }

  normalizeRecord(raw) {
    const lines = (raw.packages || [])
      .filter((pkg) => !/CANCEL/.test((pkg.grouping_metadata || {}).status || ""))
      .flatMap((pkg) => pkg.order_lines || []);

    return {
      date:      new Date(raw.order_date).toISOString(),
      total:     raw.summary.grand_total,
      storeName: "Target",
      items: lines
        .filter((line) => line.quantity > 0 && line.item.unit_price != null)
        .map((line) => ({
          name:  line.item.description.trim().substring(0, 150),
          price: line.item.unit_price,
          qty:   line.quantity,
          unit:  "each",
        })),
      metadata: { orderId: raw.order_number },
    };
  }
}
