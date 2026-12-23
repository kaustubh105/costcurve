// Every adapter is complete, and the shared code never names a store.
const fs = require("fs"), path = require("path");
const { ext, run } = require("./lib");
const read = (f) => fs.readFileSync(path.join(ext, f), "utf8");
run("registry", async ({ ctx, id, popup, check }) => {
  const p = await popup(null);
  const adapters = await p.evaluate(async () => (await import("./adapters/registry.js")).ADAPTERS.map((a) => ({
    id: a.storeId, name: a.storeName, hosts: a.hostPatterns, fetch: a.fetchPatterns, scripts: a.contentScripts, via: a.fetchVia, ids: a.storeIds, charts: a.charts.map((c) => c.type),
  })));
  const ids = adapters.map((a) => a.id), manifest = JSON.parse(read("manifest.json"));
  check("store IDs are unique", new Set(ids).size === ids.length, ids);
  for (const a of adapters) {
    const problems = [
      ...[...a.hosts, ...a.fetch].filter((h) => !manifest.host_permissions.includes(h)).map((h) => "not in manifest: " + h),
      ...a.scripts.filter((s) => !fs.existsSync(path.join(ext, s))).map((s) => "missing file: " + s),
      ...[a.via, ...a.ids].filter((s) => !ids.includes(s)).map((s) => "unknown store: " + s),
      ...(a.via === a.id && a.scripts.length === 0 ? ["no way to fetch"] : []),
      ...(a.charts.length === 0 ? ["no charts"] : []),
    ];
    check(a.name + " adapter is complete", problems.length === 0, problems);
  }
  const used = new Set(adapters.flatMap((a) => [...a.hosts, ...a.fetch]));
  check("asks for no unused site or permission", manifest.host_permissions.every((h) => used.has(h)) && manifest.permissions.join() === "storage,scripting", manifest);

  // Without the "tabs" permission, Chrome shows us the address of supported sites only
  await ctx.route(/^https:/, (r) => r.fulfill({ contentType: "text/html", body: "<h1>x</h1>" }));
  const plain = await ctx.newPage(); await plain.goto(`chrome-extension://${id}/popup.html`);
  const seen = {};
  for (const url of [...adapters.map((a) => a.hosts[0].replace("*", "page?q=1")), "https://example.com/"]) {
    const site = await ctx.newPage(); await site.goto(url); await site.bringToFront();
    seen[url] = (await plain.evaluate(() => chrome.runtime.sendMessage({ type: "GET_ADAPTER" }))).storeId;
    await site.close();
  }
  check("recognises each site, and no others", Object.values(seen).join() === [...ids, null].join(), seen);

  for (const f of ["background.js", "popup.js", "charts.js", "storage.js"]) {
    const code = read(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "").toLowerCase();
    const named = ids.filter((s) => new RegExp("\\b" + s + "\\b").test(code));
    check(f + " names no store", named.length === 0, named);
  }
  check("unsupported page lists every site", await p.evaluate((n) => n.every((x) => document.querySelector(".supported-list").textContent.includes(x)), adapters.map((a) => a.name)));
  check("no popup errors", p.errs.length === 0, p.errs);
});
