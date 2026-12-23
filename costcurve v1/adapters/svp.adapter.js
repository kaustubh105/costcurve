/**
 * svp.adapter.js - Silicon Valley Power (City of Santa Clara) electricity
 *
 * Bills are on the city's "My Utilities Account" site. One record per bill,
 * with the usage from the meter readings that the bill covers.
 */

import { BaseAdapter } from "./adapter.interface.js";
import { billChart, usageChart } from "./utility.charts.js";

const ELECTRICITY = { name: "Electricity", slot: 0, match: () => true };

export class SvpAdapter extends BaseAdapter {
  constructor() {
    super({
      storeId: "svp",
      storeName: "Silicon Valley Power",
      hostPatterns: ["https://mua.santaclaraca.gov/*", "https://www.siliconvalleypower.com/*"],
      fetchPatterns: ["https://mua.santaclaraca.gov/*"],
      contentScripts: ["adapters/svp.content.js"],
      fetchOptions: { yearsBack: 3 },
      defaultWindow: "1Y",
      charts: [billChart([ELECTRICITY]), usageChart(ELECTRICITY, "usageKwh", "kWh")],
    });
  }

  // raw: { billDate: "YYYY-MM-DD", total, usageKwh: number | null }
  normalizeRecord(raw) {
    const { billDate, total, usageKwh } = raw;
    return {
      _id: "svp-" + billDate,
      date: billDate + "T12:00:00.000Z",
      total,
      storeName: "Silicon Valley Power",
      items: usageKwh > 0 ? [{ name: "Electricity (kWh)", price: total / usageKwh, qty: usageKwh }] : [],
      metadata: { utilityType: "electricity", usageKwh, period: billDate.slice(0, 7) },
    };
  }
}
