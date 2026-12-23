// CVS on fake pages: page-world script, module lookup, paging, tab choice.
const home = "<title>home</title><h1>no order code</h1>";
// Minimal webpack runtime: orders module under a different id and export name than the old hard-coded ones.
const orders = `<title>orders</title><script>
const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const mods = {
  111: (m, e) => { e.consumer = "uses getOrderHistoryList only"; },
  4242: (m, e) => { e.Zz = {
    getProfileInfo: async () => ({ statusCode: "0000", data: { profile: { extraCareDetails: { shortCardNumber: "TEST" } }, linkedSSKs: [] } }),
    getOrderHistoryList: async (b) => ({ data: { statusCode: "0000", page: { isLastPage: b.page.number === 2 },
      orders: [{ number: "ORD" + b.page.number, date: day(b.page.number), totalCost: "$9.00", type: ["STORE"] }] } }),
    getOrderDetails: async (n) => n === "ORD2" ? { data: { statusCode: "9999" } } : ({ data: { statusCode: "0000", order: {
      cost: { total: "12.50", subTotal: "11.50", tax: "1.00" },
      inStore: [{ fsItems: [{ name: "Soap", qty: "2", priceTotal: "11.50", itemSize: "3", itemSizeUOM: "CT" }] }] } } }),
  }; },
};
const req = (id) => { if (!mods[id]) throw new Error("missing " + id); const m = { exports: {} }; mods[id](m, m.exports, req); return m.exports; };
req.m = mods;
const chunk = window.webpackChunk_N_E = []; chunk.push = (c) => c[2] ? c[2](req) : undefined;
</script>`;

require("./lib").run("cvs", async ({ ctx, popup, refresh, stored, check }) => {
  await ctx.route("https://www.cvs.com/**", (r) => r.fulfill({ contentType: "text/html", body: r.request().url().includes("/account/order") ? orders : home }));
  const h = await ctx.newPage(); const errs = [];
  h.on("pageerror", (e) => errs.push(e.message));
  const p = await popup("cvs");
  let s = await refresh(p);
  check("no tab open: asks for one", s.error && /open CVS in a tab/.test(s.text), s);
  await h.goto("https://www.cvs.com/");
  s = await refresh(p);
  check("homepage only: points to order history", s.error && /order-history/.test(s.text), s);
  check("no page errors", errs.length === 0, errs);
  await (await ctx.newPage()).goto("https://www.cvs.com/account/order/order-history");
  await h.bringToFront();
  s = await refresh(p);
  check("order tab is used even when the homepage tab is in front", s.text === "2 new, 0 updated.", s);
  const d = (await stored()).cvs.records, a = d.find((x) => x.metadata.orderId === "ORD1");
  check("total and item normalised", a && a.total === 12.5 && a.items[0].name === "Soap (3 CT)" && a.items[0].unitPrice === 5.75, a);
  s = await refresh(p);
  check("second refresh changes nothing", s.text === "0 new, 0 updated.", s);
});
