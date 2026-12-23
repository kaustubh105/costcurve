// Target on fake pages: key lookup, paging, cancelled items, partial failures.
const KEY = "a".repeat(40), OTHER = "b".repeat(40);
require("./lib").run("target", async ({ ctx, popup, refresh, stored, chartState, check }) => {
  let signedIn = false, failDetail = true, hiccups = 1;
  const page = `<script>window.x = "{\\"apiKey\\":\\"${OTHER}\\",\\"a\\":{\\"apiKey\\":\\"${KEY}\\"},\\"b\\":{\\"apiKey\\":\\"${KEY}\\"}}"</script><h1>orders</h1>`;
  const line = (description, unit_price, quantity) => ({ quantity, item: { description, unit_price } });
  const order = (n, packages) => ({ order_number: n, order_date: new Date(Date.now() - 864e5).toISOString().slice(0, 10) + "T12:00:00.000Z", summary: { grand_total: 21.5 }, packages });
  const details = {
    100: order("100", [
      { grouping_metadata: { status: "STAT_DELIVERED" }, order_lines: [line("Tide&#174; Pods", 5, 4), line("Removed", 3, 0)] },
      { grouping_metadata: { status: "STAT_CANCELED" }, order_lines: [line("Cancelled lamp", 40, 1)] },
    ]),
    200: order("200", [{ grouping_metadata: { status: "STAT_SHIPPED" }, order_lines: [line("Towel", 20, 1)] }]),
  };
  await ctx.route("https://www.target.com/**", (r) => r.fulfill({ contentType: "text/html", body: page }));
  await ctx.route("https://api.target.com/**", (r) => {
    const q = r.request(), u = new URL(q.url());
    const headers = { "access-control-allow-origin": "https://www.target.com", "access-control-allow-credentials": "true", "access-control-allow-headers": "x-api-key" };
    const json = (body, status = 200) => r.fulfill({ status, headers, contentType: "application/json", body: JSON.stringify(body) });
    if (q.method() === "OPTIONS") return json({});
    if (!signedIn || q.headers()["x-api-key"] !== KEY) return json({}, 401);
    if (u.pathname.endsWith("/history")) {
      const o = details[u.searchParams.get("page_number") === "1" ? 100 : 200];
      return json({ total_pages: 2, orders: [{ ...o, packages: [{ order_lines: [{ quantity: 1, item: { description: "x" } }] }] }] });
    }
    const id = u.pathname.split("/").pop();
    if (id === "100" && hiccups-- > 0) return json({}, 503);
    return id === "200" && failDetail ? json({}, 500) : json(details[id]);
  });

  await (await ctx.newPage()).goto("https://www.target.com/orders");
  const p = await popup("target");
  let s = await refresh(p);
  check("signed out: asks to sign in", s.error && /sign in to Target/.test(s.text), s);
  signedIn = true; s = await refresh(p);
  let d = (await stored()).target.records;
  check("both pages read; brief failure retried, lasting one kept with a warning", d.length === 2 && s.error && /missing for 1 order/.test(s.text), [s, d]);
  failDetail = false; s = await refresh(p);
  check("next refresh completes it", s.text === "0 new, 1 updated.", s);
  d = (await stored()).target.records.find((r) => r.metadata.orderId === "100");
  check("total, price and quantity; cancelled items left out", d.total === 21.5 && d.items.length === 1 && d.items[0].price === 5 && d.items[0].qty === 4, d);
  check("names are decoded", d.items[0].name === "Tide\u00ae Pods", d.items);
  const c = await chartState(p);
  check("charts drawn", c["Spending Trend"].subtitle === "Total: $43.00" && Object.keys(c["Top Items"].series).length === 2, c);
  check("no popup errors", p.errs.length === 0, p.errs);
});
