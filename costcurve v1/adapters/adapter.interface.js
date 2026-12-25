/**
 * adapter.interface.js - CostCurve adapter contract
 *
 * An adapter describes everything CostCurve needs to know about one site.
 * background.js and popup.js work only through this contract and must not
 * mention individual stores.
 *
 * ADDING A SITE
 *  1. adapters/<name>.adapter.js  - extend BaseAdapter
 *  2. adapters/<name>.content.js  - answer COSTCURVE_FETCH messages
 *  3. adapters/registry.js        - add it to ADAPTERS
 *  4. manifest.json               - add its hostPatterns to host_permissions
 *
 * The content script is injected when the user refreshes, and replies with
 *   { ok: true, data: [raw, ...], warning?, backgroundFetching? }
 *   { ok: false, error }            (shown to the user)
 * With backgroundFetching it may send more later:
 *   { type: "RECORDS_BATCH",  storeId, records: [raw, ...] }
 *   { type: "FETCH_COMPLETE", storeId, failed: ["2023", ...] }
 */

import { findTab, askContentScript } from "./site.js";

/**
 * Chart definitions, drawn by charts.js:
 *   { type: "spending", title }   total per day
 *   { type: "topItems", title }   unit price of the most bought items
 *   { type: "series",   title,    one line per series, one y axis
 *     series:  [{ name, slot, match(record) }],
 *     metrics: [{ label, value(record), format(number), showTotal? }],
 *     xLabel?(record) }
 * Several metrics give the chart a selector; each must make sense on one axis.
 * slot is the series' fixed colour (0-7), kept the same across charts.
 */
export const DEFAULT_CHARTS = [
  { type: "spending", title: "Spending Trend" },
  { type: "topItems", title: "Top Items" },
];

export class BaseAdapter {
  /**
   * @param {string}   storeId         unique ID, used as the storage key
   * @param {string}   storeName       display name
   * @param {string[]} hostPatterns    pages where the popup shows this store
   * @param {string}   [label]         popup heading, if not storeName
   * @param {string[]} [contentScripts] files injected into the site on refresh
   * @param {string[]} [fetchPatterns] pages that can be fetched from, if not hostPatterns
   * @param {object}   [fetchOptions]  passed to the content script
   * @param {string}   [fetchVia]      storeId of the adapter that supplies the data
   * @param {string[]} [storeIds]      stores shown together and supplied by this adapter
   * @param {object[]} [charts]        see above
   * @param {string}   [defaultWindow] time filter selected first
   * @param {string}   [currencySymbol] shown on spending and topItems charts
   */
  constructor({
    storeId, storeName, hostPatterns,
    label = storeName, contentScripts = [], fetchPatterns = hostPatterns,
    fetchOptions = {}, fetchVia = storeId, storeIds = [storeId],
    charts = DEFAULT_CHARTS, defaultWindow = "1M", currencySymbol = "$",
  }) {
    Object.assign(this, {
      storeId, storeName, hostPatterns, label, contentScripts, fetchPatterns,
      fetchOptions, fetchVia, storeIds, charts, defaultWindow, currencySymbol,
    });
  }

  matchesUrl(url) {
    return this.hostPatterns.some((pattern) => {
      // Convert glob-style patterns like "https://www.costco.com/*" to regex
      const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
      return new RegExp(`^${escaped}$`).test(url);
    });
  }

  /** Get raw records from the site. Override if messaging a content script does not fit. */
  async fetchRaw() {
    const tab = await findTab(this.fetchPatterns, this.storeName);
    return askContentScript(tab.id, this.contentScripts, {
      type: "COSTCURVE_FETCH",
      options: this.fetchOptions,
    });
  }

  /** Which of storeIds a normalised record belongs to. */
  storeIdFor(_record) {
    return this.storeId;
  }

  /**
   * Turn a raw record into { date, total, items, storeName?, metadata }.
   * metadata needs a stable ID (see dedupKey in storage.js).
   */
  normalizeRecord(_raw) {
    throw new Error(`${this.storeId}: normalizeRecord() not implemented`);
  }
}
