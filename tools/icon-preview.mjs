// Builds dist/icon-preview.html: the app icon and menu bar icon at several sizes, for checking by eye.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const app = readFileSync(join(root, "src/app.js"), "utf8");
const start = app.indexOf("  function rr(g,");
const end = app.indexOf("  // ------------------------------------------------------------------ permission gate");
const code = app.slice(start, end);

writeFileSync(join(root, "dist/icon-preview.html"), `<!doctype html><meta charset=utf8><title>Icon preview</title>
<style>body{margin:0;font:13px system-ui;display:grid;grid-template-columns:1fr 1fr}section{padding:24px;display:flex;gap:24px;align-items:end;flex-wrap:wrap}
.l{background:#eef1f5}.d{background:#1d1f24;color:#ddd}.tray{display:flex;gap:10px;align-items:center;padding:6px 10px;border-radius:6px}
.l .tray{background:#e3e3e3}.d .tray{background:#2b2b2b}.d .tray canvas{filter:invert(1)}</style>
<section class="l"></section><section class="d"></section>
<script>${code}
for (const sec of document.querySelectorAll("section")) {
  for (const px of [512, 128, 64, 32]) { const c = document.createElement("canvas"); c.width = c.height = px * 2; c.style.width = c.style.height = px + "px"; paintIcon(c.getContext("2d"), px * 2); sec.append(c); }
  const t = document.createElement("div"); t.className = "tray";
  const c = document.createElement("canvas"); c.width = c.height = 36; c.style.width = c.style.height = "18px"; paintTray(c.getContext("2d"), 36);
  t.append(c, "menu bar"); sec.append(t);
}
</script>`);
console.log("dist/icon-preview.html");
