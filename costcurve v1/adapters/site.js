/**
 * site.js - helpers adapters use to reach a site's open tab
 */

/**
 * Find an open tab for a site. Favours tabs matching prefer(tab), then the tab
 * the user is looking at, then the most recently used one.
 */
export async function findTab(patterns, siteName, prefer = () => false) {
  const tabs = await chrome.tabs.query({ url: patterns });
  if (tabs.length === 0) {
    throw new Error("Please open " + siteName + " in a tab, sign in and try again.");
  }
  const score = (t) => (prefer(t) ? 2 : 0) + (t.active ? 1 : 0);
  tabs.sort((a, b) => score(b) - score(a) || (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return tabs[0];
}

/**
 * Send a message to a site's content script, injecting it first if the tab has
 * none (it was never used, or the extension has been reloaded since).
 */
export async function askContentScript(tabId, files, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (err) {
    if (!err.message || !err.message.includes("Receiving end does not exist")) throw err;
    await chrome.scripting.executeScript({ target: { tabId }, files });
    return chrome.tabs.sendMessage(tabId, message);
  }
}

/**
 * Run a function defined by a script in the page's own MAIN world and return
 * its result. Only for sites whose data is reachable solely through their own
 * JavaScript; chrome.* messaging is unavailable there.
 */
export async function callPageScript(tabId, files, functionName, argument) {
  const target = { tabId };
  await chrome.scripting.executeScript({ target, files, world: "MAIN" });
  const [injection] = await chrome.scripting.executeScript({
    target,
    world: "MAIN",
    func: (name, arg) => window[name](arg),
    args: [functionName, argument],
  });
  return injection && injection.result;
}
