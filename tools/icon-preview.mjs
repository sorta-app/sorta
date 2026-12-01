// Builds dist/icon-preview.html: the app icon and menu bar icon at several sizes, for checking by eye.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// the icon code the app draws with (src/ui/icon.js), as a script exposing SortaIcon
const code = (
  await build({
    entryPoints: [join(root, "src/ui/icon.js")],
    bundle: true,
    format: "iife",
    globalName: "SortaIcon",
    write: false,
  })
).outputFiles[0].text;

mkdirSync(join(root, "dist"), { recursive: true });
writeFileSync(
  join(root, "dist/icon-preview.html"),
  `<!doctype html><meta charset=utf8><title>Icon preview</title>
<style>body{margin:0;font:13px system-ui;display:grid;grid-template-columns:1fr 1fr}section{padding:24px;display:flex;gap:24px;align-items:end;flex-wrap:wrap}
.l{background:#eef1f5}.d{background:#1d1f24;color:#ddd}.tray{display:flex;gap:10px;align-items:center;padding:6px 10px;border-radius:6px}
.l .tray{background:#e3e3e3}.d .tray{background:#2b2b2b}.d .tray canvas{filter:invert(1)}</style>
<section class="l"></section><section class="d"></section>
<script>${code}
for (const sec of document.querySelectorAll("section")) {
  for (const px of [512, 128, 64, 32]) { const c = document.createElement("canvas"); c.width = c.height = px * 2; c.style.width = c.style.height = px + "px"; SortaIcon.paintIcon(c.getContext("2d"), px * 2); sec.append(c); }
  const t = document.createElement("div"); t.className = "tray";
  const c = document.createElement("canvas"); c.width = c.height = 36; c.style.width = c.style.height = "18px"; SortaIcon.paintTray(c.getContext("2d"), 36);
  t.append(c, "menu bar"); sec.append(t);
}
</script>`,
);
console.log("dist/icon-preview.html");
