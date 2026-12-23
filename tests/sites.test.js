// Costco, CPAU and a billing-page utility on fake pages: tokens never stored, errors reach the popup.
require("./lib").run("sites", async ({ ctx, sw, popup, refresh, chartState, shot, check }) => {
  let costco = 200, gasOk = false, elecOk = true, kwhCost = 10;
  await ctx.route("https://www.costco.com/**", (r) => r.fulfill({ contentType: "text/html", body: "<h1>costco</h1>" }));
  await ctx.route("https://www.pge.com/**", (r) => r.fulfill({ contentType: "text/html", body: r.request().url().includes("billing")
    ? "<table><tr class='bill-row'><td>March 3, 2026</td><td>x</td><td>$1,142.30</td></tr><tr class='bill-row'><td>Total</td><td>x</td><td>$9</td></tr></table>" : "<h1>pge</h1>" }));
  await ctx.route("https://ecom-api.costco.com/**", (r) => r.fulfill({ status: r.request().method() === "OPTIONS" ? 200 : costco, contentType: "application/json",
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
    body: JSON.stringify({ data: { receiptsWithCounts: { receipts: [{ transactionBarcode: "B1", transactionDate: new Date().toISOString().slice(0, 10), total: 13, warehouseName: "X", itemArray: [
      { itemNumber: "123456", itemDescription01: "EGGS", unit: 2, amount: 20 }, { itemNumber: "999", itemDescription01: "/ 0123456", unit: -1, amount: -5 },
      { itemNumber: "888", itemDescription01: "/STORE COUPON", unit: -1, amount: -2 }] }] } } }) }));
  await ctx.route("https://mycpau.cityofpaloalto.org/**", (r) => {
    const u = r.request().url();
    if (!u.includes("Ajax")) return r.fulfill({ contentType: "text/html", headers: { "set-cookie": "sess=SECRETCOOKIE; path=/" }, body: '<input id="hdnCSRFToken" value="SECRETCSRF">' });
    if (!(u.includes("Gas") ? gasOk : elecOk)) return r.fulfill({ status: 500, body: "" });
    const type = JSON.parse(r.request().postData()).Type, now = new Date();
    // Rows per price tier; electricity cost adds a monthly total row
    const rows = type === "C" ? [[90.4, "Tier1Usage"], [9.6, "Tier2Usage"]] : type === "D" && !u.includes("Gas") ? [[4, "Tier1Usage"], [kwhCost, "TierMUsage"]] : [[type === "D" ? kwhCost : 100]];
    const day = `${now.getMonth() + 1}/1/${String(now.getFullYear()).slice(2)}`;
    return r.fulfill({ contentType: "application/json", body: JSON.stringify({ d: JSON.stringify({ objUsageGenerationResultSetTwo: rows.map(([UsageValue, UsageType]) => ({ UsageDate: day, UsageValue, UsageType })) }) }) });
  });
  const stored = () => sw.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));

  const c = await ctx.newPage(); await c.goto("https://www.costco.com/");
  const cp = await popup("costco");
  let s = await refresh(cp);
  check("costco signed out: error shown", s.error && !s.hidden && /log in to Costco/.test(s.text), s);
  await c.evaluate(() => { localStorage.idToken = "SECRETTOKEN"; localStorage.clientID = "SECRETCLIENT"; });
  await c.reload();
  s = await refresh(cp);
  check("costco refresh: counts shown, error cleared", !s.error && s.text === "1 new, 0 updated.", s);
  const receipt = JSON.parse(await stored()).costcurve_data.costco.records[0];
  check("costco discount comes off its item; lines still add up", receipt.items.length === 2 && receipt.items[0].price === 7.5 && receipt.items[0].discount === 5 && receipt.items.reduce((n, i) => n + i.price * i.qty, 0) === 13, receipt.items);
  check("costco top items show the discounted price only", JSON.stringify((await chartState(cp))["Top Items"].series) === '{"EGGS":[7.5]}', await chartState(cp));
  costco = 401; s = await refresh(cp);
  check("costco expired: error shown, chart kept", s.error && /expired/.test(s.text) && await cp.isVisible('[data-chart="Spending Trend"] canvas'), s);

  await (await ctx.newPage()).goto("https://mycpau.cityofpaloalto.org/Portal/dashboard.aspx");
  const u = await popup("cpau");
  s = await refresh(u);
  check("cpau gas failure: electricity saved and warning shown", s.error && /Gas/.test(s.text) && JSON.parse(await stored()).costcurve_data.cpau.records.length === 1, s);
  gasOk = true; kwhCost = 45; s = await refresh(u);
  check("cpau later refresh: bill updated, gas added", s.text === "1 new, 1 updated.", s);
  let shown = await chartState(u);
  check("cpau gets its own charts", Object.keys(shown).join() === "Monthly Bill,Electricity,Gas" && shown["Monthly Bill"].series.Gas[0] === 45 && shown.Electricity.series.Electricity[0] === 100 && shown["Monthly Bill"].subtitle === "Total: $90.00", shown);
  check("cpau price tiers are added together", shown.Gas.series.Gas[0] === 100, shown.Gas);
  await u.selectOption('[data-chart="Electricity"] select', { index: 1 });
  shown = await chartState(u);
  check("cpau usage chart switches to rate", shown.Electricity.series.Electricity[0] === 0.45, shown.Electricity);
  gasOk = elecOk = false; s = await refresh(u);
  check("cpau both fail: error shown", s.error && /Electricity.*Gas/.test(s.text), s);

  await (await ctx.newPage()).goto("https://www.pge.com/");
  const bills = await popup("pge");
  s = await refresh(bills);
  check("page without bills: says so", s.error && /No bills found/.test(s.text), s);
  await ctx.pages().find((x) => x.url() === "https://www.pge.com/").goto("https://www.pge.com/billing");
  s = await refresh(bills);
  const bill = JSON.parse(await stored()).costcurve_data.pge.records;
  check("billing page: real bill saved, other rows ignored", s.text === "1 new, 0 updated." && bill.length === 1 && bill[0].total === 1142.3, [s, bill]);

  // Sample data, for looking at the charts
  const sample = await popup("cpau");
  await sample.evaluate(async () => {
    const recs = [];
    for (let i = 1; i <= 11; i++) {
      const d = new Date(new Date().getFullYear(), new Date().getMonth() - i, 1), period = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
      const kwh = 380 + 90 * Math.round(3 * Math.sin(i)), th = 25 + 5 * Math.round(4 * Math.cos(i / 2));
      recs.push({ date: d.toISOString(), total: +(kwh * (0.19 + i / 500)).toFixed(2), items: [{ name: "e", price: 1, qty: 1 }], metadata: { utilityType: "electricity", usageKwh: kwh, period }, _id: "e" + period });
      recs.push({ date: d.toISOString(), total: +(th * 2.1).toFixed(2), items: [{ name: "g", price: 1, qty: 1 }], metadata: { utilityType: "gas", usageTherms: th, period }, _id: "g" + period });
    }
    await (await import("./storage.js")).saveRecords("cpau", "x", recs);
  });
  await sample.reload(); await sample.waitForSelector("#loading", { state: "hidden" });
  await sample.setViewportSize({ width: 520, height: 600 }); await sample.mouse.move(200, 300); await sample.mouse.wheel(0, 2000); await sample.waitForTimeout(500);
  check("popup scrolls to the last chart", await sample.evaluate(() => document.querySelector('[data-chart="Gas"]').getBoundingClientRect().bottom <= innerHeight));
  const ticks = await cp.evaluate(() => Chart.getChart(document.querySelector('[data-chart="Top Items"] canvas')).scales.y.ticks.map((k) => k.label));
  check("price axis has no float noise", ticks.every((k) => k.length <= 7), ticks);
  await shot(sample, "cpau"); await shot(cp, "costco");

  check("no token or cookie in storage", !/SECRET|auth_tokens/.test(await stored()), "found");
  check("no popup errors", cp.errs.length + u.errs.length === 0, [cp.errs, u.errs]);
});
