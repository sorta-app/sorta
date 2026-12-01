// Run with Electron (npm run icon): draws the app icon with the same paintIcon() code the app
// uses for its Dock icon, at every size macOS wants, and packs them into build/icon.icns.
const { app, BrowserWindow } = require("electron");
const { readFileSync, writeFileSync, mkdirSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");

const root = join(__dirname, "..", "..");
const src = readFileSync(join(root, "src", "app.js"), "utf8");
const start = src.indexOf("  function rr(g,");
const end = src.indexOf("  // ------------------------------------------------------------------ permission gate");
if (start < 0 || end < 0) { console.error("Couldn't find the icon code in src/app.js"); process.exit(1); }
const code = src.slice(start, end);

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent("<!doctype html><meta charset=utf-8><body></body>"));
  const sizes = [16, 32, 64, 128, 256, 512, 1024];
  const pngs = await win.webContents.executeJavaScript(`(() => { ${code}
    const out = {};
    for (const px of ${JSON.stringify(sizes)}) { const c = document.createElement("canvas"); c.width = c.height = px; paintIcon(c.getContext("2d"), px); out[px] = c.toDataURL("image/png"); }
    return out; })()`);
  const set = join(__dirname, "..", "build", "icon.iconset");
  rmSync(set, { recursive: true, force: true });
  mkdirSync(set, { recursive: true });
  const put = (name, px) => writeFileSync(join(set, name), Buffer.from(pngs[px].split(",")[1], "base64"));
  for (const s of [16, 32, 128, 256, 512]) { put(`icon_${s}x${s}.png`, s); put(`icon_${s}x${s}@2x.png`, s * 2); }
  writeFileSync(join(__dirname, "..", "build", "icon.png"), Buffer.from(pngs[1024].split(",")[1], "base64"));
  execFileSync("/usr/bin/iconutil", ["-c", "icns", set, "-o", join(__dirname, "..", "build", "icon.icns")]);
  rmSync(set, { recursive: true, force: true });
  console.log("build/icon.icns");
  app.quit();
});
