/**
 * coned.adapter.js - Consolidated Edison (coned.com)
 *
 * Experimental: the selectors in coned.content.js have not been checked
 * against a real account.
 */

import { BillAdapter } from "./bill.adapter.js";

export class ConedAdapter extends BillAdapter {
  constructor() {
    super({
      storeId: "coned",
      storeName: "Con Edison",
      hostPatterns: [
        "https://www.coned.com/*",
        "https://coned.com/*",
        "https://www.cenhud.com/*",
      ],
    });
  }
}
