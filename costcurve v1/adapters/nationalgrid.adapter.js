/**
 * nationalgrid.adapter.js - National Grid (nationalgridus.com)
 *
 * Experimental: the selectors in nationalgrid.content.js have not been checked
 * against a real account.
 */

import { BillAdapter } from "./bill.adapter.js";

export class NationalGridAdapter extends BillAdapter {
  constructor() {
    super({
      storeId: "nationalgrid",
      storeName: "National Grid",
      hostPatterns: [
        "https://www.nationalgridus.com/*",
        "https://nationalgridus.com/*",
        "https://www.nationalgrid.com/*",
      ],
    });
  }
}
