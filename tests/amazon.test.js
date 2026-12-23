// Amazon on fake pages that copy the real 2026 layout.
require("./lib").run("amazon", async ({ ctx, sw, popup, refresh, chartState, check }) => {
  let signedIn = false; const Y = new Date().getFullYear();
  const nav = '<div id="navbar"><select><option>Whole Foods Market</option></select><a href="/wf">Whole Foods</a></div>';
  const card = (id, y, wf) => `<div class="order-card"><span>Order placed</span><span>January 2, ${y}</span><span>Total</span><span>$1.00</span><span>${id}</span><a href="${wf ? "/fopo" : "/your-orders"}/order-details?orderID=${id}">d</a></div>`;
  const pager = (y, next) => `<ul class="a-pagination"><li class="a-last${next ? "" : " a-disabled"}">${next ? `<a href="/your-orders/orders?timeFilter=year-${y}&page=${next}&ref_=x">Next</a>` : "Next"}</li></ul>`;
  const item = (name, price, qty) => `<div class="a-fixed-left-grid"><div data-component="itemImage"><img>${qty ? `<div class="od-item-view-qty"><span>${qty}</span></div>` : ""}</div><div data-component="purchasedItemsRightGrid"><div data-component="itemTitle"><a href="/dp/1">${name}</a></div><div data-component="unitPrice"><span class="a-price"><span class="a-offscreen">${price}</span><span aria-hidden="true">${price}</span></span></div></div></div>`;
  const regular = `${nav}<div data-component="shipments"><h4>Delivered March 9</h4></div>${item("Soap", "$1,010.50")}${item("Pens", "$4.00", 3)}<div class="a-row od-line-item-row"><div class="od-line-item-row-label"><span><span>Total before tax:</span></span></div><div>$1,022.50</div></div><div class="a-row od-line-item-row"><div class="od-line-item-row-label"><span><span>Grand Total:</span></span></div><div>$1,100.25</div></div>`;
  const wfItem = (n, q, a) => `<div class="a-row a-spacing-base"><div class="a-column a-span10"><div class="a-row"><div class="a-column a-span10"><a href="/dp/2">${n}</a></div></div><div class="a-row"><span class="a-size-small">${q}</span></div><div class="a-row"><span>${a}</span></div></div></div>`;
  const wf = `${nav}<h2 id="ufpo-order-status-primary">Purchased at Whole Foods Market - Town</h2>${wfItem("Apples", "Qty: 0.50 @ $4.00/lb", "$2.00")}<table><tr><td><span>Grand Total</span></td><td>$2.00</td></tr></table>`;
  await ctx.route("https://www.amazon.com/**", (r) => {
    const u = new URL(r.request().url()); const html = (body, status = 200) => r.fulfill({ status, contentType: "text/html", body });
    if (u.pathname === "/your-orders/orders") {
      if (!signedIn) return html('<form method="post" name="signIn" action="x"></form>');
      const y = +u.searchParams.get("timeFilter").slice(5), pg = u.searchParams.get("page");
      if (y === Y - 2) return html("", 503);
      if (y !== Y) return html(card(`111-0000000-000${y}`, y) + pager(y));
      return html(pg ? card("333-0000000-0000001", y) + pager(y) : card(`111-0000000-000${y}`, y) + card("222-0000000-0000001", y, true) + pager(y, 1));
    }
    if (u.pathname.includes("order-details")) return html(u.pathname.startsWith("/fopo") ? wf : regular);
    return html("<h1>amazon</h1>");
  });
  await (await ctx.newPage()).goto("https://www.amazon.com/");
  const p = await popup("amazon");
  // An Amazon order an older version filed under Whole Foods
  await p.evaluate(async (y) => (await import("./storage.js")).saveRecords("wholefoods", "Whole Foods Market", [{ date: y + "-01-02", total: 0, items: [], metadata: { orderId: `111-0000000-000${y}` } }]), Y);
  let s = await refresh(p);
  check("signed out: asks to sign in", s.error && /sign in to Amazon/i.test(s.text), s);
  signedIn = true; s = await refresh(p);
  check("signed in: both list pages read", s.text === "3 new, 0 updated.", s);
  await p.waitForFunction((y) => document.getElementById("status-msg").textContent.includes(String(y)), Y - 2, { timeout: 15000 }).catch(() => {});
  s = await p.evaluate(() => ({ text: document.getElementById("status-msg").textContent, pill: !document.getElementById("bg-fetch-pill").classList.contains("hidden") }));
  check("failed older year is named, loading pill gone", s.text.includes(`for ${Y - 2}.`) && !s.pill, s);
  const d = await sw.evaluate(async () => (await chrome.storage.local.get("costcurve_data")).costcurve_data);
  check("menu bar does not make orders Whole Foods; misfiled copy removed", d.amazon.records.length === 4 && d.wholefoods.records.length === 1, d);
  const a = d.amazon.records.find((x) => x.metadata.orderId === `111-0000000-000${Y}`);
  check("regular order: total, prices, quantity, order date", a && a.total === 1100.25 && a.items.length === 2 && a.items[0].unitPrice === 1010.5 && a.items[1].unitPrice === 4 && a.items[1].price === 12 && new Date(a.date).getMonth() === 0, a);
  const w = d.wholefoods.records[0];
  check("Whole Foods order: weight item and total", w && w.total === 2 && w.items.length === 1 && w.items[0].unit === "lb" && w.items[0].price === 4 && w.items[0].qty === 0.5, w);
  await p.click('[data-window="ALL"]');
  const c = await chartState(p);
  check("popup combines Amazon and Whole Foods", c["Spending Trend"].series["Spend ($)"].length === 3 && "Apples" in c["Top Items"].series && "Soap" in c["Top Items"].series, c);
  const wfTab = await popup("wholefoods");
  s = await refresh(wfTab);
  check("Whole Foods tab refreshes through Amazon", !s.error && s.text === "0 new, 0 updated.", s);
  check("no popup errors", p.errs.length === 0, p.errs);
});
