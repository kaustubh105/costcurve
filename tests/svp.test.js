// Silicon Valley Power on fake pages: matching readings to bills, sign-in, missing usage.
require("./lib").run("svp", async ({ ctx, popup, refresh, stored, chartState, shot, check }) => {
  let signedIn = false, readingsOk = false;
  const ago = (days) => { const [y, m, d] = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10).split("-"); return `${m}-${d}-${y}`; };
  const bill = (days, amount) => [ago(days), "0.00", amount, amount, "REGULAR BILLING"];
  const read = (days, kwh) => ["1", ago(days), "9", "9", "29", "METER READ", kwh, "kWh", ""];
  const bills = [bill(20, "60.00"), bill(50, "1,050.00"), bill(80, "14.00")];
  // Two readings for the middle bill, as after a meter swap; one not billed yet
  const reads = [read(2, "77.00"), read(25, "300.00"), read(55, "4,000.00"), read(60, "200.00"), read(85, "70.00")];
  await ctx.route("https://mua.santaclaraca.gov/**", (r) => {
    const u = r.request().url();
    if (!u.includes("/data/")) return r.fulfill({ contentType: "text/html", body: "<h1>account</h1>" });
    if (!signedIn) return r.fulfill({ contentType: "text/html", body: "<!DOCTYPE html><html><body>Log in<br></body></html>" });
    if (u.includes("Reading") && !readingsOk) return r.fulfill({ status: 500, body: "" });
    const year = u.match(/&year=(\d+)/)[1], rows = (u.includes("Reading") ? reads : bills).filter((x) => x.some((c) => c.endsWith("-" + year)));
    return r.fulfill({ contentType: "text/xml", body: `<rows>${rows.map((x) => `<row>${x.map((c) => `<cell>${c}</cell>`).join("")}</row>`).join("")}</rows>` });
  });

  await (await ctx.newPage()).goto("https://mua.santaclaraca.gov/CC/connect/users/views/UserProfile.xml");
  const p = await popup("svp");
  let s = await refresh(p);
  check("signed out: asks to sign in", s.error && /sign in to My Utilities/.test(s.text), s);
  signedIn = true; s = await refresh(p);
  check("readings fail: bills saved with a warning", s.error && /usage/.test(s.text) && (await stored()).svp.records.length === 3, s);
  readingsOk = true; s = await refresh(p);
  check("next refresh adds the usage", s.text === "0 new, 3 updated.", s);
  const d = (await stored()).svp.records.sort((a, b) => (a.date < b.date ? -1 : 1));
  check("each bill gets the readings it covers", JSON.stringify(d.map((r) => [r.total, r.metadata.usageKwh])) === "[[14,70],[1050,4200],[60,300]]", d);
  readingsOk = false; await refresh(p);
  check("a later failure keeps the usage", (await stored()).svp.records.every((r) => r.metadata.usageKwh > 0));
  let c = await chartState(p);
  check("bill and usage charts", Object.keys(c).join() === "Monthly Bill,Electricity" && c["Monthly Bill"].subtitle === "Total: $1124.00" && c.Electricity.series.Electricity.join() === "70,4200,300", c);
  await p.selectOption('[data-chart="Electricity"] select', { index: 1 });
  c = await chartState(p);
  check("rate chart", c.Electricity.series.Electricity.join() === "0.2,0.25,0.2", c.Electricity);
  await shot(p, "svp");
  check("no popup errors", p.errs.length === 0, p.errs);
});
