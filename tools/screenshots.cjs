// Screenshots for the website (repository sorta-app/sorta-app.github.io):
//   npm --prefix mac run shots -- <website folder>/img
// Opens the demo page (dist/preview.html, example files, nothing on disk is touched) in a hidden
// window, walks through the views and saves <name>.png at Retina size in the folder it's given.
const { app, BrowserWindow, nativeTheme } = require("electron");
const { writeFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "..");
const out = process.argv[2] ? require("node:path").resolve(process.argv[2]) : "";
if (!out) {
  console.error("Usage: npm --prefix mac run shots -- <website folder>/img");
  process.exit(2);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SUMMARIES = {
  "Product feeds": "Google, Meta, TikTok and Yandex product feeds → feeds",
  "AE templates": "After Effects projects, and zips that hold one → ae_templates",
  "Photoshop files": "Photoshop files, and zips full of PSDs → psd",
  Invoices: "Invoices and receipts, read by Claude → invoices/2026",
  Screenshots: "Screenshots, one folder per month → Screenshots",
};

async function shoot(theme, shots) {
  nativeTheme.themeSource = theme;
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    backgroundColor: theme === "dark" ? "#0c1117" : "#e9edf2",
    webPreferences: { backgroundThrottling: false },
  });
  try {
    await win.loadFile(join(root, "dist", "preview.html"));
  } catch {
    await wait(800);
    await win.loadFile(join(root, "dist", "preview.html"));
  } // a second window sometimes needs a moment
  const js = (code) => win.webContents.executeJavaScript(`(async () => { ${code} })()`);
  await wait(3500); // rule summaries arrive from the demo's stand-in for Claude
  // a few downloads land and get sorted, so Activity has something to show
  await js(
    `for (let i = 0; i < 3; i++) { document.querySelector("#demoBanner .btn")?.click(); await new Promise(r => setTimeout(r, 900)); }`,
  );
  await wait(4000);
  await js(
    `document.querySelector("#demoBanner").hidden = true; document.querySelectorAll(".toast, .toasts > *").forEach(t => t.remove());`,
  );
  for (const [name, code, ms] of shots) {
    await js(code);
    await wait(ms || 1200);
    // the demo marks its canned summaries "(demo)"; the site shows the kind Claude writes
    await js(`const SUMS = ${JSON.stringify(SUMMARIES)};
      document.querySelectorAll(".toast, .toasts > *").forEach(t => t.remove());
      for (const card of document.querySelectorAll("#rack .rule")) { const s = card.querySelector(".rule-sum"), n = card.querySelector("h3")?.textContent; if (s && SUMS[n]) s.textContent = SUMS[n]; }
      const ds = document.querySelector("#drawer .dr-sum"), dn = document.querySelector("#drawer .dr-head input")?.value; if (ds && SUMS[dn]) ds.value = SUMS[dn];`);
    await wait(150);
    writeFileSync(join(out, name + ".png"), (await win.webContents.capturePage()).toPNG());
    console.log(join(out, name + ".png"));
  }
  win.destroy();
}

const view = (v) =>
  `document.querySelector('[data-view="${v}"]').click(); document.querySelector(".bench-scroll")?.scrollTo(0, 0);`;

app.whenReady().then(async () => {
  mkdirSync(out, { recursive: true });
  await shoot("light", [
    ["rules", view("rules")],
    ["waiting", view("waiting")],
    ["activity", view("activity")],
    ["report", view("report"), 3500],
    [
      "editor",
      view("rules") +
        ` await new Promise(r => setTimeout(r, 500)); document.querySelector("#rack .rule .rule-main").click();`,
      2500,
    ],
    // the page's own dark theme, in the same window
    [
      "rules-dark",
      `document.querySelector("#drawer [aria-label=Close]")?.click(); document.documentElement.dataset.theme = "dark"; document.body.style.background = "#0c1117"; ` +
        view("rules"),
      1500,
    ],
  ]);
  app.quit();
});
