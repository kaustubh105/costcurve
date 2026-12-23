// Builds dist/costcurve-<version>.zip for the Chrome Web Store, without the
// developer notes, plus the same files unpacked in dist/costcurve for testing.
const { execFileSync } = require("child_process"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, ".."), source = path.join(root, "costcurve v1");
const dist = path.join(root, "dist"), stage = path.join(dist, "costcurve");
const { version } = JSON.parse(fs.readFileSync(path.join(source, "manifest.json"), "utf8"));
const zip = path.join(dist, `costcurve-${version}.zip`);

fs.rmSync(stage, { recursive: true, force: true });
fs.rmSync(zip, { force: true });
fs.cpSync(source, stage, { recursive: true, filter: (f) => !f.endsWith(".md") });

// Windows and macOS both ship bsdtar, which writes zip files
const tar = process.platform === "win32" ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
execFileSync(tar, ["-a", "-c", "-f", zip, "-C", stage, ...fs.readdirSync(stage)]);
console.log(execFileSync(tar, ["-t", "-f", zip]).toString() + path.relative(root, zip), fs.statSync(zip).size, "bytes");
