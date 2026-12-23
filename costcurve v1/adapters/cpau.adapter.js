/**
 * cpau.adapter.js — City of Palo Alto Utilities adapter
 *
 * Records from CPAU are pre-normalised by cpau.content.js before being sent
 * via the FETCH_CPAU_USAGE response. This adapter is a pass-through normaliser
 * and is also used for URL matching.
 */

import { BaseAdapter } from "./adapter.interface.js";

export class CpauAdapter extends BaseAdapter {
  constructor() {
    super({
      storeId: "cpau",
      storeName: "City of Palo Alto Utilities",
      hostPatterns: [
        "https://mycpau.cityofpaloalto.org/*",
        "https://www.cityofpaloalto.org/*",
        "https://cpau.com/*",
        "https://*.cpau.com/*",
        "https://myaccount.cityofpaloalto.org/*",
      ],
    });
  }

  normalizeRecord(raw) {
    if (raw.date && typeof raw.total === "number" && Array.isArray(raw.items)) {
      return raw;
    }
    return {
      date:  raw.date || new Date().toISOString(),
      total: this._num(raw.total || raw.totalAmount || raw.costUsd),
      items: (raw.items || []).map((i) => ({
        name:  (i.name || "Utility Charge").trim(),
        price: this._num(i.price),
        qty:   this._num(i.qty) || 1,
      })),
      metadata: raw.metadata || {},
    };
  }

  _num(val) {
    if (val == null) return 0;
    return parseFloat(String(val).replace(/[^0-9.\-]/g, "")) || 0;
  }
}
