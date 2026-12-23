/**
 * cpau.adapter.js — City of Palo Alto Utilities adapter
 *
 * Records from CPAU are pre-normalised by cpau.content.js before being sent
 * in the COSTCURVE_FETCH response, so this adapter passes them through.
 */

import { BaseAdapter } from "./adapter.interface.js";

const ELECTRICITY = { name: "Electricity", slot: 0, match: (r) => r.metadata.utilityType === "electricity" };
const GAS         = { name: "Gas",         slot: 1, match: (r) => r.metadata.utilityType === "gas" };

const month = (r) => r.metadata.period; // YYYY-MM

// Usage and unit rate for one utility, as a switch on a single chart
const usageChart = (utility, usageKey, unit) => ({
  type: "series",
  title: utility.name,
  series: [utility],
  xLabel: month,
  metrics: [
    { label: "Usage (" + unit + ")", value: (r) => r.metadata[usageKey], format: (v) => v + " " + unit },
    {
      label: "Rate ($/" + unit + ")",
      value: (r) => (r.total > 0 && r.metadata[usageKey] > 0 ? r.total / r.metadata[usageKey] : null),
      format: (v) => "$" + v.toFixed(3),
    },
  ],
});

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
        {
          type: "series",
          title: "Monthly Bill",
          series: [ELECTRICITY, GAS],
          xLabel: month,
          metrics: [{ label: "Cost ($)", value: (r) => r.total, format: (v) => "$" + v.toFixed(2), showTotal: true }],
        },
        usageChart(ELECTRICITY, "usageKwh", "kWh"),
        usageChart(GAS, "usageTherms", "therms"),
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
