/* Updates from GitHub Releases.

   Sorta isn't signed with an Apple Developer ID, and Electron's usual macOS updater (Squirrel.Mac)
   only accepts updates signed by one, so this module does the job itself:
   1. reads the latest release of the repository (GitHub's public API),
   2. downloads Sorta-mac-<arch>.zip and checks its SHA-256 against the release's SHA256SUMS.txt,
   3. unpacks it with ditto and checks the bundle id, the version and the code signature,
   4. after Sorta quits, a small script swaps the new app in place of the old one (and puts the
      old one back if the swap fails), then opens it again.
   Files downloaded by Sorta itself carry no quarantine flag, so macOS opens the new version
   without asking again. Personal builds (with Claude Code) only say a new version exists: the
   public build would replace them without that option. */
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const crypto = require("node:crypto");
const { execFile, spawn } = require("node:child_process");

const BUNDLE_ID = "app.sorta.mac";
const EVERY = 6 * 60 * 60 * 1000; // automatic checks: at start, then every 6 hours

let app, DATA, REPO, PERSONAL, emit;
let timer = null, busy = null;
const S = {
  status: "idle", // idle | checking | latest | available | downloading | ready | error
  current: "", latest: null, progress: 0, error: "", auto: true, lastCheck: 0,
  canInstall: false, why: "", personal: false, repo: "",
};

const prefsPath = () => path.join(DATA, "update.json");
const workDir = () => path.join(DATA, "tmp", "update");
const assetName = () => `Sorta-mac-${process.arch === "arm64" ? "arm64" : "x64"}.zip`;
const publicState = () => ({ ...S, latest: S.latest && { version: S.latest.version, notes: S.latest.notes, url: S.latest.url, date: S.latest.date } });
const set = (patch) => { Object.assign(S, patch); if (emit) emit(publicState()); };

function newer(a, b) { // is version a newer than b? ("1.2.10" > "1.2.9"; anything after "-" is ignored)
  const pa = String(a).split("-")[0].split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split("-")[0].split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}
const run = (bin, args, timeout = 120000) => new Promise((resolve) => {
  execFile(bin, args, { timeout, maxBuffer: 8 * 1048576 }, (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout || ""), stderr: String(stderr || ""), err }));
});

/* Where this copy of Sorta lives, and whether it can be replaced there. */
function installTarget() {
  // .../Sorta.app/Contents/MacOS/Sorta -> .../Sorta.app
  const bundle = path.resolve(app.getPath("exe"), "..", "..", "..");
  if (!app.isPackaged || !bundle.endsWith(".app")) return { bundle, ok: false, why: "Updates install only in the installed app." };
  if (bundle.startsWith("/Volumes/")) return { bundle, ok: false, why: "Sorta is running from the disk image. Drag it to Applications first, then open it from there." };
  if (bundle.includes("/AppTranslocation/")) return { bundle, ok: false, why: "macOS is running Sorta from a temporary copy. Move Sorta to Applications with Finder, then open it again." };
  try { fs.accessSync(path.dirname(bundle), fs.constants.W_OK); fs.accessSync(bundle, fs.constants.W_OK); }
  catch { return { bundle, ok: false, why: "Sorta can't write to " + path.dirname(bundle) + ". Download the new version from the release page instead." }; }
  return { bundle, ok: true, why: "" };
}

async function loadPrefs() {
  try { const j = JSON.parse(await fsp.readFile(prefsPath(), "utf8")); S.auto = j.auto !== false; S.lastCheck = Number(j.lastCheck) || 0; } catch {}
}
async function savePrefs() {
  await fsp.mkdir(DATA, { recursive: true });
  await fsp.writeFile(prefsPath(), JSON.stringify({ auto: S.auto, lastCheck: S.lastCheck }), "utf8");
}

async function gh(url, accept = "application/vnd.github+json") {
  const r = await fetch(url, { headers: { accept, "user-agent": "Sorta-Updater", "x-github-api-version": "2022-11-28" }, signal: AbortSignal.timeout(30000) });
  if (r.status === 404) throw Object.assign(new Error("No release has been published yet."), { code: "no_release" });
  if (r.status === 403 || r.status === 429) throw new Error("GitHub asked Sorta to wait before checking again. It will try later.");
  if (!r.ok) throw new Error("GitHub answered " + r.status + ".");
  return r;
}

async function check(manual = false) {
  if (busy) return busy;
  busy = (async () => {
    const before = S.status;
    set({ status: before === "ready" ? "ready" : "checking", error: "" });
    try {
      const rel = await (await gh(`https://api.github.com/repos/${REPO}/releases/latest`)).json();
      const version = String(rel.tag_name || "").replace(/^v/, "");
      const asset = (rel.assets || []).find((a) => a.name === assetName());
      const sums = (rel.assets || []).find((a) => a.name === "SHA256SUMS.txt");
      S.lastCheck = Date.now(); await savePrefs().catch(() => {});
      if (!version || !newer(version, S.current)) { set({ status: before === "ready" ? "ready" : "latest", latest: null }); return publicState(); }
      if (S.status === "ready" && S.latest && S.latest.version === version) return publicState();
      const latest = { version, notes: String(rel.body || "").slice(0, 4000), url: rel.html_url, date: rel.published_at, zip: asset && asset.browser_download_url, sums: sums && sums.browser_download_url };
      set({ status: "available", latest });
      if (!PERSONAL && S.auto && S.canInstall && latest.zip && latest.sums) await download();
      return publicState();
    } catch (e) {
      if (e.code === "no_release") set({ status: "latest", latest: null });
      else set({ status: before === "ready" ? "ready" : "error", error: (manual ? "" : "Automatic check: ") + e.message });
      return publicState();
    }
  })().finally(() => { busy = null; });
  return busy;
}

async function download() {
  const L = S.latest;
  if (!L) throw new Error("There's no new version to download.");
  if (PERSONAL) throw new Error("This is a personal build. Build the new version with npm run dist:personal.");
  if (!S.canInstall) throw new Error(S.why);
  if (!L.zip || !L.sums) throw new Error("The release is missing " + (!L.zip ? assetName() : "SHA256SUMS.txt") + ".");
  const dir = workDir();
  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.mkdir(dir, { recursive: true });
  try {
    set({ status: "downloading", progress: 0, error: "" });
    // the expected checksum first, from the same release
    const sumsText = await (await gh(L.sums, "application/octet-stream")).text();
    const line = sumsText.split("\n").find((l) => l.trim().endsWith(" " + assetName()) || l.trim().endsWith("*" + assetName()));
    const want = line && line.trim().split(/\s+/)[0].toLowerCase();
    if (!want || !/^[0-9a-f]{64}$/.test(want)) throw new Error("SHA256SUMS.txt has no line for " + assetName() + ".");
    // the zip, hashed while it streams to disk
    const zip = path.join(dir, assetName());
    const r = await fetch(L.zip, { headers: { "user-agent": "Sorta-Updater" }, signal: AbortSignal.timeout(15 * 60 * 1000) });
    if (!r.ok || !r.body) throw new Error("The download failed (" + r.status + ").");
    const total = Number(r.headers.get("content-length")) || 0;
    const hash = crypto.createHash("sha256");
    const out = fs.createWriteStream(zip);
    let got = 0, lastSent = 0;
    for await (const chunk of r.body) {
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise((res) => out.once("drain", res));
      got += chunk.length;
      if (total && Date.now() - lastSent > 250) { lastSent = Date.now(); set({ progress: got / total }); }
    }
    await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
    if (hash.digest("hex") !== want) throw new Error("The download doesn't match its checksum, so Sorta threw it away.");
    // unpack and check what's inside before anything is replaced
    const unpacked = path.join(dir, "new");
    const x = await run("/usr/bin/ditto", ["-x", "-k", zip, unpacked], 300000);
    if (!x.ok) throw new Error("Sorta couldn't unpack the update: " + x.stderr.trim().slice(0, 200));
    const appPath = path.join(unpacked, "Sorta.app");
    const plist = path.join(appPath, "Contents", "Info.plist");
    const id = (await run("/usr/bin/plutil", ["-extract", "CFBundleIdentifier", "raw", plist])).stdout.trim();
    const ver = (await run("/usr/bin/plutil", ["-extract", "CFBundleShortVersionString", "raw", plist])).stdout.trim();
    if (id !== BUNDLE_ID) throw new Error("The update isn't Sorta (bundle id " + (id || "missing") + ").");
    if (ver !== L.version) throw new Error("The update says it's version " + ver + ", not " + L.version + ".");
    const sig = await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", appPath], 120000);
    if (!sig.ok) throw new Error("The update's code signature doesn't check out.");
    await fsp.rm(zip, { force: true });
    set({ status: "ready", progress: 1, readyPath: appPath });
    return publicState();
  } catch (e) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    set({ status: "error", progress: 0, error: e.message });
    throw e;
  }
}

/* Replaces the app once this process has exited. relaunch: open the new version afterwards. */
function startSwap(relaunch) {
  const t = installTarget();
  if (S.status !== "ready" || !S.readyPath || !t.ok) return false;
  const backup = path.join(workDir(), "previous-" + Date.now() + ".app");
  const script = path.join(workDir(), "swap.sh");
  fs.writeFileSync(script, [
    "#!/bin/sh",
    "# Sorta's updater: waits for Sorta to quit, puts the new version in place of the old one, keeps the old one if that fails.",
    'pid="$1"; old="$2"; new="$3"; backup="$4"; relaunch="$5"',
    'i=0; while kill -0 "$pid" 2>/dev/null && [ $i -lt 600 ]; do sleep 0.2; i=$((i+1)); done',
    'mv "$old" "$backup" || exit 1',
    'if mv "$new" "$old"; then rm -rf "$backup"; else mv "$backup" "$old"; fi',
    '[ "$relaunch" = "1" ] && /usr/bin/open "$old"',
    "exit 0", "",
  ].join("\n"), { mode: 0o755 });
  const child = spawn("/bin/sh", [script, String(process.pid), t.bundle, S.readyPath, backup, relaunch ? "1" : "0"], { detached: true, stdio: "ignore" });
  child.unref();
  return true;
}

module.exports = {
  async setup(o) {
    app = o.app; DATA = o.dataDir; REPO = o.repo; PERSONAL = !!o.personal; emit = o.emit;
    await loadPrefs();
    const t = installTarget();
    Object.assign(S, { current: app.getVersion(), canInstall: t.ok, why: t.why, personal: PERSONAL, repo: REPO });
    // a half-finished download from an earlier run is useless now
    await fsp.rm(workDir(), { recursive: true, force: true }).catch(() => {});
    const tick = () => { if (S.auto && app.isPackaged) check(false); };
    setTimeout(tick, Math.max(20000, S.lastCheck + EVERY - Date.now()));
    timer = setInterval(tick, EVERY);
  },
  state: () => publicState(),
  check: () => check(true),
  download: () => download(),
  async setAuto(on) { S.auto = !!on; await savePrefs(); set({}); if (S.auto && app.isPackaged && S.status !== "ready") check(false); return publicState(); },
  /* "Restart to update": swap now and open the new version. */
  installNow() { return startSwap(true); },
  /* Quitting with an update ready installs it (automatic mode), without reopening. */
  installOnQuit() { return S.auto && !PERSONAL ? startSwap(false) : false; },
  stop() { if (timer) clearInterval(timer); },
};
