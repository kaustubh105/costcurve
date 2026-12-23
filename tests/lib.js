const path = require("path"), fs = require("fs"), os = require("os");
// EXT=<folder> tests another copy, such as an unpacked store package
const ext = exports.ext = process.env.EXT || path.join(__dirname, "..", "costcurve v1");

// Use Playwright from npm install, or the copy inside a global Playwright MCP
function loadPlaywright() {
  try { return require("playwright"); } catch (_) { /* not installed here */ }
  return require(path.join(process.env.APPDATA || "", "npm/node_modules/@playwright/mcp/node_modules/playwright-core"));
}
const { chromium } = exports.playwright = loadPlaywright();

// Runs fn against the real plugin in a throwaway headless Chromium. Tests serve
// fake sites with ctx.route, so no real account or website is involved.
exports.run = async (name, fn) => {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), "cc-test-"));
  const ctx = await chromium.launchPersistentContext(prof, { channel: "chromium", headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  let failed = 0;
  const check = (what, ok, extra) => { if (!ok) failed++; console.log(`[${name}]`, ok ? "PASS" : "FAIL", what, ok ? "" : JSON.stringify(extra)); };
  try {
    const isOurs = (w) => w.url().endsWith("/background.js");
    let sw; for (let i = 0; i < 40 && !(sw = ctx.serviceWorkers().find(isOurs)); i++) await new Promise((r) => setTimeout(r, 250));
    if (!sw) throw new Error("plugin worker did not start");
    const id = new URL(sw.url()).host;
    // Opens the popup as a tab, pretending the active tab belongs to storeId
    const popup = async (storeId) => {
      const p = await ctx.newPage(); p.errs = [];
      p.on("pageerror", (e) => p.errs.push(e.message));
      await p.addInitScript((storeId) => {
        const real = chrome.runtime.sendMessage.bind(chrome.runtime);
        chrome.runtime.sendMessage = (m, ...a) => m.type === "GET_ADAPTER" ? Promise.resolve({ ok: true, storeId }) : real(m, ...a);
      }, storeId);
      await p.goto(`chrome-extension://${id}/popup.html`);
      await p.waitForSelector("#loading", { state: "hidden" });
      return p;
    };
    const refresh = async (p) => {
      await p.click("#btn-refresh");
      await p.waitForFunction(() => !document.getElementById("btn-refresh").disabled, null, { timeout: 25000 });
      return p.evaluate(() => { const e = document.getElementById("status-msg"); return { text: e.textContent, error: e.classList.contains("error"), hidden: e.classList.contains("hidden") }; });
    };
    const stored = () => sw.evaluate(async () => (await chrome.storage.local.get("costcurve_data")).costcurve_data || {});
    const chartState = (p) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll("[data-chart]")].map((b) => {
      const c = Chart.getChart(b.querySelector("canvas"));
      return [b.dataset.chart, c ? { labels: c.data.labels, series: Object.fromEntries(c.data.datasets.map((d) => [d.label, d.data])), subtitle: b.querySelector(".chart-subtitle").textContent } : null];
    })));
    const shot = (p, name) => process.env.SHOTS ? p.setViewportSize({ width: 520, height: 600 }).then(() => p.waitForTimeout(1200)).then(() => p.screenshot({ path: path.join(process.env.SHOTS, name + ".png"), fullPage: true })) : null;
    await fn({ ctx, sw, id, popup, refresh, stored, chartState, shot, check });
  } catch (e) { failed++; console.log(`[${name}] ERROR`, e.message); }
  finally { await ctx.close(); fs.rmSync(prof, { recursive: true, force: true }); }
  console.log(`[${name}]`, failed ? failed + " FAILED" : "ALL PASSED"); process.exit(failed ? 1 : 0);
};
