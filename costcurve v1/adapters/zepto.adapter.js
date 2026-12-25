/**
 * zepto.adapter.js - Zepto grocery orders (India, in rupees)
 *
 * normalizeRecord takes an order as read by zepto.content.js. Its items are
 * missing if the order's own page could not be loaded.
 */

import { BaseAdapter } from "./adapter.interface.js";

export class ZeptoAdapter extends BaseAdapter {
  constructor() {
    super({
      storeId: "zepto",
      storeName: "Zepto",
      hostPatterns: ["https://www.zepto.com/*"],
      contentScripts: ["adapters/zepto.content.js"],
      currencySymbol: "\u20b9",
    });
  }

  normalizeRecord(raw) {
    return {
      date:      raw.day + "T12:00:00.000Z",
      total:     raw.total,
      storeName: "Zepto",
      items: (raw.items || []).map((item) => ({
        // Pack sizes of the same product are priced separately
        name:  item.name.substring(0, 150) + (item.size ? " (" + item.size + ")" : ""),
        price: item.lineTotal / item.quantity, // Zepto shows the whole line, after vouchers
        qty:   item.quantity,
        unit:  "each",
      })),
      metadata: { orderId: raw.id },
    };
  }
}
