// Runs every *.test.js in parallel, each in its own throwaway browser.
const { spawn } = require("child_process"), fs = require("fs"), path = require("path");
const tests = fs.readdirSync(__dirname).filter((f) => f.endsWith(".test.js"));
Promise.all(tests.map((f) => new Promise((resolve) => {
  let out = "";
  const child = spawn(process.execPath, [path.join(__dirname, f)]);
  const timer = setTimeout(() => { out += "TIMED OUT\n"; child.kill(); }, 90000);
  child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d));
  child.on("close", (code) => { clearTimeout(timer); process.stdout.write(out); resolve(code === 0); });
}))).then((ok) => {
  const failed = tests.filter((_, i) => !ok[i]);
  console.log(failed.length ? "FAILED: " + failed.join(", ") : "All " + tests.length + " test files passed");
  process.exit(failed.length ? 1 : 0);
});
