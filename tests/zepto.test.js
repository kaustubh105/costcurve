// Zepto on fake pages: sign-in, list that grows on scroll, line prices, rupees, older orders in batches.
require("./lib").run("zepto", async ({ ctx, popup, refresh, stored, chartState, shot, check }) => {
  let signedIn = false, broken = true;
  const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  const when = (n) => { const d = new Date(Date.now() - (n + 1) * 864e5); return { iso: d.toISOString().slice(0, 10), shown: `${d.getUTCDate()}th ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, 11:45 pm` }; };
  const card = (n, status = "delivered", total = "\u20b91,250.50") => `<div data-testid="order-card"><p>Order ${status}</p><p>${total}</p><p>Placed at ${when(n).shown}</p><a href="/order/id-${n}?isArchived=true"></a></div>`;
  const tile = (name, size, qty, price, old = "") => `<div data-testid="order-item-tile"><p class="x_item-tile__title">${name}</p><p class="x_item-tile__separator-dot">${size}</p><p class="x_item-tile__available-quantity">${qty} unit</p><div class="x_item-tile__price-container"><p class="x_item-tile__price">\u20b9${price}</p>${old && `<p class="x_item-tile__original-price">\u20b9${old}</p>`}</div></div>`;
  const cards = [card(0), card(1, "cancelled"), ...Array.from({ length: 14 }, (_, i) => card(i + 2, "delivered", "\u20b9100"))];
  // The last five cards appear only after scrolling
  const list = `<body style="height:3000px"><div id="l">${cards.slice(0, 11).join("")}</div><script>addEventListener("scroll", () => setTimeout(() => { document.getElementById("l").innerHTML = ${JSON.stringify(cards.join(""))}; }, 300), { once: true })</script>`;
  // The bill, which follows the items, appears late
  const order = (n) => `<div id="o">${tile("Milk", "500 ml", 1, 30)}</div><script>setTimeout(() => { document.getElementById("o").innerHTML = ${JSON.stringify((n === "0" ? tile("Milk", "500 ml", 2, "60") + tile("Milk", "1 l", 1, "1,190.50", "1,300") + tile("Gift", "1 pc", 1, 0, 99) : tile("Milk", "500 ml", 4, 100)) + "<p>Bill Summary</p>")}; }, 300)</script>`;
  await ctx.route("https://www.zepto.com/**", (r) => {
    const u = new URL(r.request().url()), id = (u.pathname.match(/^\/order\/id-(\d+)/) || [])[1];
    const body = !signedIn ? "<p>Please login to check orders.</p>" : id ? (id === "3" && broken ? "<p>Something went wrong</p>" : order(id)) : u.pathname === "/account/orders" ? list : "<h1>home</h1>";
    r.fulfill({ contentType: "text/html; charset=utf-8", body });
  });

  const site = await ctx.newPage(); await site.goto("https://www.zepto.com/");
  const p = await popup("zepto");
  let s = await refresh(p);
  check("signed out: asks to log in", s.error && /log in to Zepto/.test(s.text), s);

  signedIn = true; broken = false; s = await refresh(p);
  await p.waitForFunction(() => document.getElementById("bg-fetch-pill").classList.contains("hidden"), null, { timeout: 20000 });
  let d = (await stored()).zepto.records;
  check("all delivered orders saved, including those loaded by scrolling", d.length === 15 && !s.error && !d.some((r) => r.metadata.orderId === "id-1"), [s, d.length]);
  check("every order has items", d.every((r) => r.items.length > 0), d.filter((r) => !r.items.length));
  const first = d.find((r) => r.metadata.orderId === "id-0");
  check("total and the day shown on the site", first.total === 1250.5 && first.date.slice(0, 10) === when(0).iso, [first, when(0)]);
  check("line price divided by quantity; pack sizes kept apart", first.items.map((i) => [i.name, i.price, i.qty].join()).join("|") === "Milk (500 ml),30,2|Milk (1 l),1190.5,1|Gift (1 pc),0,1", first.items);

  const c = await chartState(p);
  check("charts are in rupees", c["Spending Trend"].subtitle === "Total: \u20b92650.50", c["Spending Trend"].subtitle);
  const labels = await p.evaluate(() => [...document.querySelectorAll("[data-chart] canvas")].map((el) => { const y = Chart.getChart(el).scales.y; return y.ticks.map((t) => t.label).join(" "); }));
  check("axes have no dollar sign", labels.length === 2 && labels.every((l) => l.includes("\u20b9") && !l.includes("$")), labels);
  check("no frames left on the page", await site.locator("iframe").count() === 0);
  await shot(p, "zepto");

  s = await refresh(p);
  await p.waitForFunction(() => document.getElementById("bg-fetch-pill").classList.contains("hidden"), null, { timeout: 20000 });
  check("second refresh changes nothing", s.text === "0 new, 0 updated." && (await stored()).zepto.records.length === 15, s);
  check("no popup errors", p.errs.length === 0, p.errs);
});
