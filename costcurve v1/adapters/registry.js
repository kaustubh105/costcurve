/**
 * registry.js — Central adapter registry
 *
 * Import every adapter here and add it to ADAPTERS.
 * The rest of the extension resolves adapters by URL through this registry.
 *
 * Adding a new adapter:
 * 1. Create adapters/<name>.adapter.js extending BaseAdapter.
 * 2. Import it below and add new YourAdapter() to ADAPTERS.
 * 3. Add a matching content script and manifest.json entries.
 */

import { CostcoAdapter }       from "./costco.adapter.js";
import { WholeFoodsAdapter }   from "./wholefoods.adapter.js";
import { AmazonAdapter }       from "./amazon.adapter.js";
import { CvsAdapter }          from "./cvs.adapter.js";
import { PgeAdapter }          from "./pge.adapter.js";
import { CpauAdapter }         from "./cpau.adapter.js";
import { ConedAdapter }        from "./coned.adapter.js";
import { NationalGridAdapter } from "./nationalgrid.adapter.js";

export const ADAPTERS = [
  new CostcoAdapter(),
  new WholeFoodsAdapter(),
  new AmazonAdapter(),
  new CvsAdapter(),
  new PgeAdapter(),
  new CpauAdapter(),
  new ConedAdapter(),
  new NationalGridAdapter(),
];

/**
 * Find the adapter whose hostPatterns match the given URL.
 * @param {string} url
 * @returns {import('./adapter.interface.js').BaseAdapter | null}
 */
export function getAdapterForUrl(url) {
  return ADAPTERS.find((a) => a.matchesUrl(url)) ?? null;
}
