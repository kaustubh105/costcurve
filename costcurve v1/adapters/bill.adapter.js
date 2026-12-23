/**
 * bill.adapter.js - base for utilities read from a billing history page
 *
 * bills.content.js does the reading; each site only supplies its selectors.
 */

import { BaseAdapter } from "./adapter.interface.js";

const amount = (text) => parseFloat(String(text || "0").replace(/[^0-9.]/g, "")) || 0;

export class BillAdapter extends BaseAdapter {
  constructor({ storeId, ...options }) {
    super({
      storeId,
      contentScripts: ["adapters/bills.content.js", `adapters/${storeId}.content.js`],
      charts: [{ type: "spending", title: "Bills" }],
      defaultWindow: "1Y",
      ...options,
    });
  }

  /** @param {object} raw { billDate, totalAmount, items: [{ name, price }] }, all strings */
  normalizeRecord(raw) {
    const date = new Date(raw.billDate).toISOString();
    return {
      date,
      total: amount(raw.totalAmount),
      items: (raw.items || []).map((i) => ({
        name:  (i.name || "Charge").trim(),
        price: amount(i.price),
        qty:   1,
      })),
      metadata: { _id: "bill-" + date.slice(0, 10) },
    };
  }
}
