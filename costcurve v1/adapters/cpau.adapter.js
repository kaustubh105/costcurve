/**
 * cpau.adapter.js — City of Palo Alto Utilities adapter
 *
 * Records from CPAU are pre-normalised by cpau.content.js before being sent
 * in the COSTCURVE_FETCH response, so this adapter passes them through.
 */

import { BaseAdapter } from "./adapter.interface.js";
import { billChart, usageChart } from "./utility.charts.js";

const ELECTRICITY = { name: "Electricity", slot: 0, match: (r) => r.metadata.utilityType === "electricity" };
const GAS         = { name: "Gas",         slot: 1, match: (r) => r.metadata.utilityType === "gas" };

const month = (r) => r.metadata.period; // YYYY-MM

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
      fetchPatterns: ["https://mycpau.cityofpaloalto.org/*"], // the portal with the usage API
      contentScripts: ["adapters/cpau.content.js"],
      fetchOptions: { yearsBack: 3 },
      defaultWindow: "1Y",
      charts: [
        billChart([ELECTRICITY, GAS], month),
        usageChart(ELECTRICITY, "usageKwh", "kWh", month),
        usageChart(GAS, "usageTherms", "therms", month),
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
