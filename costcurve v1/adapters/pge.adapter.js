/**
 * pge.adapter.js - Pacific Gas & Electric (pge.com)
 *
 * Experimental: the selectors in pge.content.js have not been checked
 * against a real account.
 */

import { BillAdapter } from "./bill.adapter.js";

export class PgeAdapter extends BillAdapter {
  constructor() {
    super({
      storeId: "pge",
      storeName: "PG&E",
      hostPatterns: [
        "https://www.pge.com/*",
        "https://m.pge.com/*",
        "https://account.pge.com/*",
      ],
    });
  }
}
