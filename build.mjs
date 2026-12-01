// Inlines src/*.css and src/*.js into one page: dist/sorta.html
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = (f) => readFileSync(join(root, "src", f), "utf8");

let html = src("index.html");
html = html.replace(/\/\*INLINE:([\w.-]+)\*\//g, (_, file) => {
  const text = src(file);
  if (file.endsWith(".js")) return text.replace(/<\/script/gi, "<\\/script");
  if (file.endsWith(".css")) return text.replace(/<\/style/gi, "<\\/style");
  return text;
});

mkdirSync(join(root, "dist"), { recursive: true });
writeFileSync(join(root, "dist", "sorta.html"), html);
console.log("dist/sorta.html", (html.length / 1024).toFixed(1) + " KB");

// Local preview only: the same skeleton the artifact host wraps around the page.
const skeleton = `<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light;box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif}img{max-width:100%}[hidden]{display:none!important}</style></head><body>`;
writeFileSync(join(root, "dist", "preview.html"), skeleton + html + "</body></html>");

// The Mac app (mac/): the same page, with mac/host.js in front of the app scripts. host.js builds
// window.claude.use("desktop" | "sample") from the Electron preload, so app.js runs unchanged.
const host = readFileSync(join(root, "mac", "host.js"), "utf8").replace(/<\/script/gi, "<\\/script");
const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' data: blob:">`;
const macPage = (skeleton.replace("<meta charset=utf8>", "<meta charset=utf8>" + csp + "<title>Sorta</title>") + html + "</body></html>")
  .replace(/<script type="application\/json" id="claude-artifacts-manifest">[\s\S]*?<\/script>\s*/, "")
  .replace("<script>", () => "<script>\n" + host + "\n</script>\n<script>");
mkdirSync(join(root, "mac", "app"), { recursive: true });
writeFileSync(join(root, "mac", "app", "index.html"), macPage);
console.log("mac/app/index.html", (macPage.length / 1024).toFixed(1) + " KB");
