/**
 * adapter.interface.js — CostCurve Adapter Contract
 *
 * Every site adapter must export an object conforming to this interface.
 * Adapters live in adapters/<name>.adapter.js and are registered in
 * adapters/registry.js.
 *
 * ─────────────────────────────────────────────────────────────────
 * ADDING A NEW SITE
 * ─────────────────────────────────────────────────────────────────
 * 1. Create  adapters/<yoursite>.adapter.js  implementing AdapterInterface.
 * 2. Create  adapters/<yoursite>.content.js  with DOM scraping logic that
 *    calls chrome.runtime.sendMessage({ type: "RECORD", storeId, storeName, record }).
 * 3. Register the adapter in  adapters/registry.js.
 * 4. Add the host_permissions and content_scripts entry to manifest.json.
 * ─────────────────────────────────────────────────────────────────
 *
 * @typedef {Object} AdapterInterface
 *
 * @property {string}   storeId
 *   Unique machine-readable ID for this store, e.g. "costco".
 *
 * @property {string}   storeName
 *   Human-readable display name, e.g. "Costco".
 *
 * @property {string[]} hostPatterns
 *   URL patterns that belong to this store.  Used by the popup to decide
 *   which adapter is active on the current tab.
 *   Example: ["https://www.costco.com/*"]
 *
 * @property {function(string): boolean} matchesUrl
 *   Returns true if the given URL belongs to this store.
 *
 * @property {function(object): object} normalizeRecord
 *   Receives the raw data object from the content script and returns a
 *   normalised record:
 *   { date: <ISO8601 string>, total: <number>, items: [{name, price, qty}] }
 */

/**
 * Base helper — adapters can extend or ignore this.
 */
export class BaseAdapter {
  constructor({ storeId, storeName, hostPatterns }) {
    this.storeId = storeId;
    this.storeName = storeName;
    this.hostPatterns = hostPatterns;
  }

  matchesUrl(url) {
    return this.hostPatterns.some((pattern) => {
      // Convert glob-style patterns like "https://www.costco.com/*" to regex
      const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
      return new RegExp(`^${escaped}$`).test(url);
    });
  }

  /** Override in subclass */
  normalizeRecord(raw) {
    throw new Error(`${this.storeId}: normalizeRecord() not implemented`);
  }
}
