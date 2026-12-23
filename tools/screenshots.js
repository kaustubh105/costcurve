// Draws the store listing images in store/images from the real popup and made-up data.
const fs = require("fs"), os = require("os"), path = require("path");
const { playwright: { chromium }, ext } = require("../tests/lib");
const out = path.join(__dirname, "..", "store", "images");
const icon = "data:image/png;base64," + fs.readFileSync(path.join(ext, "icons", "icon128.png")).toString("base64");

const SHOTS = [
  { file: "1-spending", store: "amazon", title: "See where your money goes", text: "Chart your spending from the stores you already shop at." },
  { file: "2-prices", store: "costco", scrollTo: "Top Items", title: "Spot price creep", text: "Follow the price of the things you buy most often." },
  { file: "3-utilities", store: "cpau", title: "Watch your energy bills", text: "Compare what you use with what you pay for each unit." },
];

// Runs in the popup page: fills storage with invented purchases
async function seed() {
  const { saveRecords } = await import("./storage.js");
  let n = 7; const random = () => (n = (n * 16807) % 2147483647) / 2147483647;
  const day = (ago) => new Date(Date.now() - ago * 864e5).toISOString();
  const shop = (id, name, products, every) => {
    const records = [];
    for (let ago = 355; ago > 2; ago -= every) {
      const items = products.filter(() => random() < 0.75).map(([item, price, rise]) => ({ name: item, price: +(price * (1 + rise * (1 - ago / 355) + random() * 0.04)).toFixed(2), qty: 1, unit: "each" }));
      if (items.length) records.push({ date: day(ago), total: +(items.reduce((s, i) => s + i.price, 0) + random() * 60).toFixed(2), storeName: name, items, metadata: { orderId: id + ago } });
    }
    return saveRecords(id, name, records);
  };
  await shop("costco", "Costco", [["Eggs, 24 ct", 7.5, 0.3], ["Olive oil, 2 L", 19, 0.25], ["Coffee beans", 15.5, 0.35], ["Paper towels", 22, 0.08], ["Chicken breast", 26, 0.1], ["Almond butter", 10.5, -0.1]], 24);
  await shop("amazon", "Amazon", [["Dish soap", 9, 0.1], ["Phone cable", 13, 0], ["Notebook set", 16, 0.05], ["Vitamins", 21, 0.1]], 17);
  await shop("wholefoods", "Whole Foods Market", [["Sourdough", 6.5, 0.15], ["Bananas", 2.4, 0.1], ["Greek yogurt", 7, 0.12]], 13);
  const bills = [];
  for (let i = 11; i >= 1; i--) {
    const d = new Date(new Date().getFullYear(), new Date().getMonth() - i, 1), period = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
    const winter = (1 + Math.cos((d.getMonth() / 12) * 2 * Math.PI)) / 2, kwh = Math.round(310 + 70 * (1 - winter) + random() * 40), therms = Math.round(9 + 34 * winter + random() * 4);
    bills.push({ _id: "e" + period, date: d.toISOString(), total: +(kwh * (0.21 + (11 - i) * 0.003)).toFixed(2), items: [], metadata: { utilityType: "electricity", usageKwh: kwh, period } });
    bills.push({ _id: "g" + period, date: d.toISOString(), total: +(therms * 2.4).toFixed(2), items: [], metadata: { utilityType: "gas", usageTherms: therms, period } });
  }
  await saveRecords("cpau", "City of Palo Alto Utilities", bills);
}

const css = "*{margin:0;box-sizing:border-box}body{background:radial-gradient(circle at 75% 40%,#263056,#0f1117 70%);color:#e8eaf2;font-family:'Segoe UI',system-ui,sans-serif;height:100vh;display:flex;align-items:center}";
const slide = (s, image) => `<style>${css}body{padding:0 56px;gap:48px}.t{width:440px}img.i{width:64px;border-radius:14px}h1{font-size:50px;line-height:1.1;margin:28px 0 18px}p{font-size:23px;line-height:1.45;color:#aab2c8}small{display:block;margin-top:36px;font-size:15px;color:#8891a8}img.p{width:680px;border-radius:14px;box-shadow:0 24px 70px #000a;border:1px solid #2d3148}</style>
<div class="t"><img class="i" src="${icon}"><h1>${s.title}</h1><p>${s.text}</p><small>Shown with sample data</small></div><img class="p" src="${image}">`;
const tile = `<style>${css}body{justify-content:center;gap:20px}img{width:92px;border-radius:20px}h1{font-size:40px}p{font-size:18px;color:#aab2c8;margin-top:4px}</style><img src="${icon}"><div><h1>CostCurve</h1><p>Your spending, over time</p></div>`;

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "cc-shots-"));
  const ctx = await chromium.launchPersistentContext(profile, { channel: "chromium", headless: true, deviceScaleFactor: 2, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker", { timeout: 10000 });
    const url = `chrome-extension://${new URL(worker.url()).host}/popup.html`;
    const first = await ctx.newPage(); await first.goto(url); await first.evaluate(seed);
    const draw = async (html, width, height, file) => {
      const p = await ctx.newPage(); await p.setViewportSize({ width, height }); await p.setContent(html, { waitUntil: "load" });
      await p.screenshot({ path: path.join(out, file + ".png"), scale: "css" }); await p.close();
    };
    for (const s of SHOTS) {
      const p = await ctx.newPage(); await p.setViewportSize({ width: 580, height: 600 });
      await p.addInitScript((storeId) => {
        const real = chrome.runtime.sendMessage.bind(chrome.runtime);
        chrome.runtime.sendMessage = (m, ...a) => m.type === "GET_ADAPTER" ? Promise.resolve({ ok: true, storeId }) : real(m, ...a);
      }, s.store);
      await p.goto(url); await p.waitForSelector("#loading", { state: "hidden" });
      await p.evaluate(() => { document.body.style.width = "580px"; }); await p.click('[data-window="1Y"]');
      if (s.scrollTo) await p.evaluate((t) => document.querySelector(`[data-chart="${t}"]`).scrollIntoView({ block: "end" }), s.scrollTo);
      await p.mouse.move(1, 1); await p.waitForTimeout(1300);
      await draw(slide(s, "data:image/png;base64," + (await p.screenshot()).toString("base64")), 1280, 800, s.file);
    }
    await draw(tile, 440, 280, "promo-tile");
  } finally { await ctx.close(); fs.rmSync(profile, { recursive: true, force: true }); }
  console.log("images:", fs.readdirSync(out).join(", ")); process.exit(0);
})().catch((e) => { console.error("ERROR", e.message); process.exit(1); });
