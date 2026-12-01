/* Updates from GitHub Releases.

   Sorta isn't signed with an Apple Developer ID, and Electron's usual macOS updater (Squirrel.Mac)
   only accepts updates signed by one, so this module does the job itself:
   1. reads the latest release of the repository (GitHub's public API; pre-releases are skipped),
   2. downloads Sorta-mac-<arch>.zip and checks its SHA-256 against the release's SHA256SUMS.txt,
   3. unpacks it with ditto and checks the bundle id, the version and the code signature, and, when
      package.json names a signing certificate (sortaUpdates.certSha1), that the update is signed
      with exactly that certificate,
   4. after Sorta quits, a small script swaps the new app in place of the old one, puts the old one
      back if anything fails, and writes what happened to update-result.json for the next start.
   Files downloaded by Sorta itself carry no quarantine flag, so macOS doesn't ask again before
   opening the new version. Personal builds (with Claude Code) only say a new version exists: the
   public build would replace them without that option. */
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const crypto = require("node:crypto");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { execFile, spawn } = require("node:child_process");

const BUNDLE_ID = "app.sorta.mac";
const EVERY = 6 * 60 * 60 * 1000; // automatic checks: soon after start, then every 6 hours

let app,
  DATA,
  REPO,
  PERSONAL,
  CERT = "",
  emit;
let timer = null,
  checking = null,
  downloading = null,
  shuttingDown = false;
const S = {
  status: "idle", // idle | checking | latest | available | downloading | ready | error
  current: "",
  latest: null,
  progress: 0,
  error: "",
  auto: true,
  lastCheck: 0,
  canInstall: false,
  why: "",
  personal: false,
  repo: "",
};

const prefsPath = () => path.join(DATA, "update.json");
const resultPath = () => path.join(DATA, "update-result.json");
const workDir = () => path.join(DATA, "tmp", "update");
const assetName = () => `Sorta-mac-${process.arch === "arm64" ? "arm64" : "x64"}.zip`;
const publicState = () => ({
  status: S.status,
  current: S.current,
  progress: S.progress,
  error: S.error,
  auto: S.auto,
  lastCheck: S.lastCheck,
  canInstall: S.canInstall,
  why: S.why,
  personal: S.personal,
  repo: S.repo,
  latest: S.latest && { version: S.latest.version, notes: S.latest.notes, url: S.latest.url, date: S.latest.date },
});
const set = (patch) => {
  Object.assign(S, patch);
  if (emit) emit(publicState());
};

/* "1.2.10" > "1.2.9", and a final version is newer than its own pre-releases ("1.2.0" > "1.2.0-rc.1"). */
function parseVersion(v) {
  const [core, pre = ""] = String(v).replace(/^v/, "").split("-", 2);
  return { nums: core.split(".").map((n) => parseInt(n, 10) || 0), pre };
}
function newer(a, b) {
  const A = parseVersion(a),
    B = parseVersion(b);
  for (let i = 0; i < 3; i++) if ((A.nums[i] || 0) !== (B.nums[i] || 0)) return (A.nums[i] || 0) > (B.nums[i] || 0);
  if (!A.pre !== !B.pre) return !A.pre; // the final beats any pre-release of the same version
  return A.pre.localeCompare(B.pre, "en", { numeric: true }) > 0;
}
const run = (bin, args, timeout = 120000) =>
  new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 8 * 1048576 }, (err, stdout, stderr) =>
      resolve({ ok: !err, stdout: String(stdout || ""), stderr: String(stderr || ""), err }),
    );
  });

/* Where this copy of Sorta lives, and whether it can be replaced there. */
function installTarget() {
  // .../Sorta.app/Contents/MacOS/Sorta -> .../Sorta.app
  const bundle = path.resolve(app.getPath("exe"), "..", "..", "..");
  if (!app.isPackaged || !bundle.endsWith(".app"))
    return { bundle, ok: false, why: "Updates install only in the installed app." };
  if (bundle.startsWith("/Volumes/"))
    return {
      bundle,
      ok: false,
      why: "Sorta is running from the disk image. Drag it to Applications first, then open it from there.",
    };
  if (bundle.includes("/AppTranslocation/"))
    return {
      bundle,
      ok: false,
      why: "macOS is running Sorta from a temporary copy. Move Sorta to Applications with Finder, then open it again.",
    };
  try {
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
    fs.accessSync(bundle, fs.constants.W_OK);
  } catch {
    return {
      bundle,
      ok: false,
      why: "Sorta can't write to " + path.dirname(bundle) + ". Download the new version from the release page instead.",
    };
  }
  return { bundle, ok: true, why: "" };
}

async function loadPrefs() {
  try {
    const j = JSON.parse(await fsp.readFile(prefsPath(), "utf8"));
    S.auto = j.auto !== false;
    S.lastCheck = Number(j.lastCheck) || 0;
  } catch {}
}
async function savePrefs() {
  await fsp.mkdir(DATA, { recursive: true });
  await fsp.writeFile(prefsPath(), JSON.stringify({ auto: S.auto, lastCheck: S.lastCheck }), "utf8");
}
/* What the swap script reported after the last quit, once. */
async function lastResult() {
  try {
    const j = JSON.parse(await fsp.readFile(resultPath(), "utf8"));
    await fsp.rm(resultPath(), { force: true });
    return j;
  } catch {
    return null;
  }
}

async function gh(url, accept = "application/vnd.github+json") {
  const r = await fetch(url, {
    headers: { accept, "user-agent": "Sorta-Updater", "x-github-api-version": "2022-11-28" },
    signal: AbortSignal.timeout(30000),
  });
  if (r.status === 404) throw Object.assign(new Error("No release has been published yet."), { code: "no_release" });
  if (r.status === 403 || r.status === 429)
    throw new Error("GitHub asked Sorta to wait before checking again. It will try later.");
  if (!r.ok) throw new Error("GitHub answered " + r.status + ".");
  return r;
}

function check(manual = false) {
  // while a version downloads or waits to be installed, a check has nothing to change
  if (downloading || S.status === "ready") return Promise.resolve(publicState());
  if (checking) return checking;
  checking = (async () => {
    set({ status: "checking", error: "" });
    try {
      const rel = await (await gh(`https://api.github.com/repos/${REPO}/releases/latest`)).json();
      const version = String(rel.tag_name || "").replace(/^v/, "");
      const find = (name) => (rel.assets || []).find((a) => a.name === name);
      S.lastCheck = Date.now();
      await savePrefs().catch(() => {});
      if (rel.draft || rel.prerelease || !version || !newer(version, S.current)) {
        set({ status: "latest", latest: null });
        return publicState();
      }
      const zip = find(assetName()),
        sums = find("SHA256SUMS.txt");
      set({
        status: "available",
        latest: {
          version,
          notes: String(rel.body || "").slice(0, 4000),
          url: rel.html_url,
          date: rel.published_at,
          zip: zip && zip.browser_download_url,
          sums: sums && sums.browser_download_url,
        },
      });
    } catch (e) {
      if (e.code === "no_release") set({ status: "latest", latest: null });
      else set({ status: "error", error: (manual ? "" : "Automatic check: ") + e.message });
    } finally {
      checking = null;
    }
    if (S.status === "available" && !PERSONAL && S.auto && S.canInstall && S.latest.zip && S.latest.sums) {
      try {
        await download();
      } catch {} // download() reports its own errors in the state
    }
    return publicState();
  })();
  return checking;
}

function download() {
  if (downloading) return downloading;
  downloading = doDownload().finally(() => {
    downloading = null;
  });
  return downloading;
}
async function doDownload() {
  const L = S.latest;
  if (S.status === "ready") return publicState();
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
    const line = sumsText
      .split("\n")
      .map((l) => l.trim())
      .find((l) => /^[0-9a-fA-F]{64}\s+\*?/.test(l) && l.replace(/^[0-9a-fA-F]{64}\s+\*?/, "") === assetName());
    const want = line && line.slice(0, 64).toLowerCase();
    if (!want) throw new Error("SHA256SUMS.txt has no line for " + assetName() + ".");
    // the zip, hashed while it streams to disk
    const zip = path.join(dir, assetName());
    const r = await fetch(L.zip, {
      headers: { "user-agent": "Sorta-Updater" },
      signal: AbortSignal.timeout(15 * 60 * 1000),
    });
    if (!r.ok || !r.body) throw new Error("The download failed (" + r.status + ").");
    const total = Number(r.headers.get("content-length")) || 0;
    const hash = crypto.createHash("sha256");
    let got = 0,
      lastSent = 0;
    const meter = new Transform({
      transform(chunk, _enc, cb) {
        hash.update(chunk);
        got += chunk.length;
        if (total && Date.now() - lastSent > 250) {
          lastSent = Date.now();
          set({ progress: got / total });
        }
        cb(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(r.body), meter, fs.createWriteStream(zip));
    if (hash.digest("hex") !== want)
      throw new Error("The download doesn't match its checksum, so Sorta threw it away.");
    // unpack and check what's inside before anything is replaced
    const unpacked = path.join(dir, "new");
    const x = await run("/usr/bin/ditto", ["-x", "-k", zip, unpacked], 300000);
    if (!x.ok) throw new Error("Sorta couldn't unpack the update: " + x.stderr.trim().slice(0, 200));
    await fsp.rm(zip, { force: true });
    const appPath = path.join(unpacked, "Sorta.app");
    const plist = path.join(appPath, "Contents", "Info.plist");
    const id = (await run("/usr/bin/plutil", ["-extract", "CFBundleIdentifier", "raw", plist])).stdout.trim();
    const ver = (await run("/usr/bin/plutil", ["-extract", "CFBundleShortVersionString", "raw", plist])).stdout.trim();
    if (id !== BUNDLE_ID) throw new Error("The update isn't Sorta (bundle id " + (id || "missing") + ").");
    if (ver !== L.version) throw new Error("The update says it's version " + ver + ", not " + L.version + ".");
    const req = CERT ? [`-R=identifier "${BUNDLE_ID}" and certificate leaf = H"${CERT}"`] : [];
    const sig = await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", ...req, appPath], 120000);
    if (!sig.ok)
      throw new Error(
        CERT
          ? "The update isn't signed with Sorta's certificate, so Sorta won't install it."
          : "The update's code signature doesn't check out.",
      );
    set({ status: "ready", progress: 1, readyPath: appPath });
    return publicState();
  } catch (e) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    set({ status: "error", progress: 0, error: e.message });
    throw e;
  }
}

/* Replaces the app once this process has exited. relaunch: open Sorta again afterwards (the new
   version, or the old one if the swap failed). */
function startSwap(relaunch) {
  const t = installTarget();
  if (S.status !== "ready" || !S.readyPath || !t.ok) return false;
  // the old copy waits next to the new one, on the same disk, so both moves are plain renames
  const backup = path.join(path.dirname(t.bundle), ".Sorta-before-update.app");
  const script = path.join(workDir(), "swap.sh");
  fs.writeFileSync(
    script,
    [
      "#!/bin/sh",
      "# Sorta's updater: waits for Sorta to quit, then puts the new version in place of the old one.",
      "# Any failure puts the old one back. The outcome goes to update-result.json for Sorta's next start.",
      "trap '' TERM HUP INT",
      'pid="$1"; old="$2"; new="$3"; backup="$4"; relaunch="$5"; result="$6"; version="$7"',
      'report() { printf \'{"ok":%s,"version":"%s","why":"%s","at":"%s"}\\n\' "$1" "$version" "$2" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$result"; }',
      'i=0; while kill -0 "$pid" 2>/dev/null && [ $i -lt 600 ]; do sleep 0.2; i=$((i+1)); done',
      'if kill -0 "$pid" 2>/dev/null; then report false "Sorta was still running."; exit 1; fi',
      'rm -rf "$backup"',
      'if ! mv "$old" "$backup"; then',
      '  report false "macOS didn\'t let Sorta move its old copy. If it asks, allow Sorta under Privacy & Security, App Management."',
      '  [ "$relaunch" = "1" ] && /usr/bin/open "$old"; exit 1',
      "fi",
      'if mv "$new" "$old"; then rm -rf "$backup"; report true ""',
      'else mv "$backup" "$old"; report false "The new version couldn\'t be put in place, so the old one was kept."; fi',
      '[ "$relaunch" = "1" ] && /usr/bin/open "$old"',
      "exit 0",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const child = spawn(
    "/bin/sh",
    [
      script,
      String(process.pid),
      t.bundle,
      S.readyPath,
      backup,
      relaunch ? "1" : "0",
      resultPath(),
      S.latest ? S.latest.version : "",
    ],
    { detached: true, stdio: "ignore" },
  );
  child.unref();
  return true;
}

module.exports = {
  async setup(o) {
    app = o.app;
    DATA = o.dataDir;
    REPO = o.repo;
    PERSONAL = !!o.personal;
    emit = o.emit;
    CERT = /^[0-9A-F]{40}$/i.test(String(o.certSha1 || "")) ? String(o.certSha1).toUpperCase() : "";
    await loadPrefs();
    const t = installTarget();
    Object.assign(S, { current: app.getVersion(), canInstall: t.ok, why: t.why, personal: PERSONAL, repo: REPO });
    const done = await lastResult();
    if (done && done.ok === false)
      Object.assign(S, {
        status: "error",
        error: `Sorta ${done.version || ""} couldn't be installed: ${done.why}`.replace("  ", " "),
      });
    // a half-finished download from an earlier run is useless now
    await fsp.rm(workDir(), { recursive: true, force: true }).catch(() => {});
    // macOS is shutting down or logging out: don't start replacing the app now
    try {
      require("electron").powerMonitor.on("shutdown", () => {
        shuttingDown = true;
      });
    } catch {}
    const tick = () => {
      if (S.auto && app.isPackaged) check(false);
    };
    setTimeout(tick, Math.max(20000, S.lastCheck + EVERY - Date.now()));
    timer = setInterval(tick, EVERY);
  },
  state: () => publicState(),
  check: () => check(true),
  download: () => download(),
  async setAuto(on) {
    S.auto = !!on;
    await savePrefs();
    set({});
    if (S.auto && app.isPackaged) check(false);
    return publicState();
  },
  /* "Restart to update": swap now and open Sorta again. */
  installNow() {
    return startSwap(true);
  },
  /* Quitting with an update ready installs it (automatic mode), without reopening. */
  installOnQuit() {
    return S.auto && !PERSONAL && !shuttingDown ? startSwap(false) : false;
  },
  stop() {
    if (timer) clearInterval(timer);
  },
  _newer: newer, // for tests
};
