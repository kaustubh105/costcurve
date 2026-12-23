/**
 * costco.adapter.js
 * Normalises raw receipt objects returned by Costco's GraphQL API
 * into CostCurve's standard record format.
 */

import { BaseAdapter } from "./adapter.interface.js";

export class CostcoAdapter extends BaseAdapter {
  constructor() {
    super({
      storeId: "costco",
      storeName: "Costco",
      hostPatterns: [
        "https://www.costco.com/*",
        "https://www.costco.ca/*",
      ],
      contentScripts: ["adapters/costco.content.js"],
      fetchOptions: { yearsBack: 5 },
    });
  }

  normalizeRecord(raw) {
    const date     = this._parseDate(raw.transactionDateTime || raw.transactionDate);
    const total    = this._num(raw.total);
    const subtotal = this._num(raw.subTotal);
    const taxes    = this._num(raw.taxes);

    const warehouseLabel =
      raw.warehouseName ||
      raw.warehouseShortName ||
      (raw.warehouseNumber ? "Warehouse #" + raw.warehouseNumber : "Unknown");
    const storeName = "Costco - " + warehouseLabel;

    const items = this._applyDiscounts(raw.itemArray || []).map((item) => {
      const isFuel = !!(item.fuelGradeCode || item.fuelUomCode);
      const qty    = (isFuel ? this._num(item.fuelUnitQuantity) : this._num(item.unit)) || 1;
      return {
        name:           (item.itemDescription01 || item.itemDescription02 || "Unknown Item").trim(),
        price:          item.amount / qty, // returned items have a negative qty, not a negative price
        qty:            qty,
        totalLinePrice: item.amount,
        category:       item.itemDepartmentNumber || null,
        ...(item.discount ? { discount: item.discount } : {}),
      };
    });

    const metadata = {
      receiptId:         raw.transactionBarcode || raw.invoiceNumber || null,
      transactionNumber: raw.transactionNumber || null,
      warehouseNumber:   raw.warehouseNumber || null,
      receiptType:       raw.receiptType || null,
      documentType:      raw.documentType || null,
      membershipNumber:  raw.membershipNumber || null,
      instantSavings:    this._num(raw.instantSavings),
      subtotal,
      taxes,
      warehouseAddress: {
        address1:   raw.warehouseAddress1   || null,
        address2:   raw.warehouseAddress2   || null,
        city:       raw.warehouseCity       || null,
        state:      raw.warehouseState      || null,
        country:    raw.warehouseCountry    || null,
        postalCode: raw.warehousePostalCode || null,
      },
    };

    return { date, total, storeName, items, metadata };
  }

  /**
   * Costco lists a discount as its own line, "/1234567", naming the item number
   * it applies to. Take it off that item, so item prices are what was paid.
   * A discount that names no item on the receipt stays as a separate line.
   */
  _applyDiscounts(rawItems) {
    const items = rawItems.map((item) => ({ ...item, amount: this._num(item.amount) }));
    return items.filter((line) => {
      const match = String(line.itemDescription01 || "").match(/^\s*\/\s*0*(\d+)\s*$/);
      if (!match || line.amount >= 0) return true;
      const item = items.find((i) => i.amount > 0 && String(i.itemNumber) === match[1]);
      if (!item) return true;
      item.amount   = Math.round((item.amount + line.amount) * 100) / 100;
      item.discount = Math.round(((item.discount || 0) - line.amount) * 100) / 100;
      return false;
    });
  }

  _parseDate(raw) {
    if (!raw) return new Date().toISOString();
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return new Date(raw).toISOString();
    const m = String(raw).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (m) return new Date(+m[3], +m[1] - 1, +m[2]).toISOString();
    const d = new Date(raw);
    return isNaN(d) ? new Date().toISOString() : d.toISOString();
  }

  _num(val) {
    if (val == null) return 0;
    return parseFloat(String(val).replace(/[^0-9.\-]/g, "")) || 0;
  }
}
