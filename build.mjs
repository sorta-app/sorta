/* Builds the page twice from src/:
   - dist/sorta.html: the Claude artifact (one self-contained page), plus dist/preview.html to open locally;
   - mac/app/index.html: the same page for the Electron app, with mac/host.js in front and a strict CSP.
   src/main.js and its imports are bundled by esbuild into one script, inlined into src/index.html. */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(join(root, ...p), "utf8");
const write = (rel, text) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
  console.log(rel.padEnd(22), (Buffer.byteLength(text) / 1024).toFixed(1) + " KB");
};
// inline code must not close its own tag
const inlineScript = (js) => js.replace(/<\/script/gi, "<\\/script");
const inlineStyle = (css) => css.replace(/<\/style/gi, "<\\/style");
const sha256 = (text) => "'sha256-" + createHash("sha256").update(text, "utf8").digest("base64") + "'";

const bundle = await build({
  entryPoints: [join(root, "src", "main.js")],
  bundle: true,
  format: "iife",
  target: "es2022",
  charset: "utf8",
  legalComments: "none",
  write: false,
  logLevel: "warning",
});
const app = inlineScript(bundle.outputFiles[0].text);

const page = read("src", "index.html")
  .replace("/*INLINE:styles.css*/", () => inlineStyle(read("src", "styles.css")))
  .replace("/*INLINE:app*/", () => app);
if (page.includes("/*INLINE:")) throw new Error("src/index.html has a placeholder build.mjs doesn't fill");
write("dist/sorta.html", page);

// Local preview only: the same skeleton the artifact host wraps around the page.
const head = `<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light;box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif}img{max-width:100%}[hidden]{display:none!important}</style>`;
write("dist/preview.html", head + "</head><body>" + page + "</body></html>");

// The Mac app: mac/host.js builds window.claude.use("desktop" | "sample") from the Electron preload, so the
// page runs unchanged. Only these two scripts may run: the CSP lists their hashes instead of 'unsafe-inline'.
const host = "\n" + inlineScript(read("mac", "host.js")) + "\n";
const macBody = page
  .replace(/<script type="application\/json" id="claude-artifacts-manifest">[\s\S]*?<\/script>\s*/, "")
  .replace("<script>", () => `<script>${host}</script>\n<script>`);
const scripts = [...macBody.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
if (scripts.length !== 2) throw new Error(`mac page: expected 2 inline scripts, found ${scripts.length}`);
const csp = [
  "default-src 'self'",
  `script-src ${scripts.map(sha256).join(" ")}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self' data: blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");
const macHead = head.replace(
  "<meta charset=utf8>",
  `<meta charset=utf8><meta http-equiv="Content-Security-Policy" content="${csp}"><title>Sorta</title>`,
);
write("mac/app/index.html", macHead + "</head><body>" + macBody + "</body></html>");
