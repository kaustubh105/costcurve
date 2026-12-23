/**
 * wholefoods.adapter.js
 *
 * Whole Foods purchases come from Amazon order history, so this adapter only
 * covers wholefoodsmarket.com in the popup. AmazonAdapter supplies the records.
 */

import { BaseAdapter } from "./adapter.interface.js";

export class WholeFoodsAdapter extends BaseAdapter {
  constructor() {
    super({
      storeId: "wholefoods",
      storeName: "Whole Foods",
      hostPatterns: ["https://www.wholefoodsmarket.com/*"],
      fetchVia: "amazon",
    });
  }
}
