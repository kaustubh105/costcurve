/**
 * registry.js - the list of supported sites
 *
 * See adapter.interface.js for how to add one.
 */

import { CostcoAdapter }       from "./costco.adapter.js";
import { WholeFoodsAdapter }   from "./wholefoods.adapter.js";
import { AmazonAdapter }       from "./amazon.adapter.js";
import { CvsAdapter }          from "./cvs.adapter.js";
import { TargetAdapter }       from "./target.adapter.js";
import { PgeAdapter }          from "./pge.adapter.js";
import { CpauAdapter }         from "./cpau.adapter.js";
import { SvpAdapter }          from "./svp.adapter.js";
import { ConedAdapter }        from "./coned.adapter.js";
import { NationalGridAdapter } from "./nationalgrid.adapter.js";

export const ADAPTERS = [
  new CostcoAdapter(),
  new WholeFoodsAdapter(),
  new AmazonAdapter(),
  new CvsAdapter(),
  new TargetAdapter(),
  new PgeAdapter(),
  new CpauAdapter(),
  new SvpAdapter(),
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

/** @returns {import('./adapter.interface.js').BaseAdapter | null} */
export function getAdapterById(storeId) {
  return ADAPTERS.find((a) => a.storeId === storeId) ?? null;
}
