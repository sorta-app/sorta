/* Sorta for Mac: the Electron shell around the same page that runs as a Claude artifact.
   The page talks to window.claude.use("desktop" | "sample"); mac/host.js builds those on top of
   the IPC calls below, so the page itself barely knows it left the artifact runtime. */
const {
  app,
  BrowserWindow,
  ipcMain,
  shell,
  Notification,
  Tray,
  Menu,
  nativeImage,
  session,
  systemPreferences,
} = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const { spawn } = require("node:child_process");
const llm = require("./llm");
const secrets = require("./secrets");
const dictation = require("./dictation");
const updater = require("./updater");
// "owner/name" of the GitHub repository whose releases carry the updates
const REPO =
  (String((require("./package.json").repository || {}).url || "").match(/github\.com[/:]([^/]+\/[^/.]+)/) || [])[1] ||
  "";

let FLAVOR = { personal: false };
try {
  FLAVOR = { ...FLAVOR, ...require("./build-config.json") };
} catch {}

const HOME = os.homedir();
// the Mac app keeps its rules, history and keys where Mac apps do; ~/.sorta belongs to the artifact.
// Electron's own data goes there too, and it follows HOME, so a test run with a scratch HOME
// writes nothing into the real home folder.
const DATA = path.join(HOME, "Library", "Application Support", "Sorta");
const OLD_DATA = path.join(HOME, ".sorta");
app.setPath("userData", DATA);
const expand = (p) => {
  p = String(p == null ? "" : p);
  if (p === "~") return HOME;
  if (p.startsWith("~/")) return path.join(HOME, p.slice(2));
  return p;
};
// apps opened from Finder get a bare PATH; helpers like ffmpeg and claude live in these
const PATH = [
  ...new Set([
    "/usr/local/bin",
    "/opt/homebrew/bin",
    path.join(HOME, ".local/bin"),
    ...(process.env.PATH || "/usr/bin:/bin:/usr/sbin:/sbin").split(":"),
  ]),
].join(":");
const WIN_OPTS = { titleBarStyle: "hiddenInset", dragHeight: 56, minWidth: 860, minHeight: 580 };

let win = null,
  tray = null,
  quitting = false;

if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => showWindow());

/* ---------------------------------------------------------------- IPC plumbing
   Every call answers {ok, value} or {ok: false, error: {code, message}} so error codes
   (ENOENT, EPERM, rate_limited…) reach the page intact. */
function handle(name, fn) {
  ipcMain.handle(name, async (e, ...args) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents)
      return { ok: false, error: { code: "EPERM", message: "Not allowed" } };
    try {
      return { ok: true, value: await fn(...args) };
    } catch (err) {
      return { ok: false, error: { code: (err && err.code) || "", message: (err && err.message) || String(err) } };
    }
  });
}
const send = (channel, ...args) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
};

/* ---------------------------------------------------------------- files */
const statOut = (s) => ({
  size: s.size,
  mode: s.mode,
  mtimeMs: s.mtimeMs,
  ctimeMs: s.ctimeMs,
  birthtimeMs: s.birthtimeMs,
  isFile: s.isFile(),
  isDirectory: s.isDirectory(),
  isSymbolicLink: s.isSymbolicLink(),
});
const FS = {
  readFile: (p, enc) => fsp.readFile(expand(p), enc || undefined),
  writeFile: (p, data, enc) => fsp.writeFile(expand(p), data, enc || (typeof data === "string" ? "utf8" : undefined)),
  appendFile: (p, data, enc) => fsp.appendFile(expand(p), data, enc || (typeof data === "string" ? "utf8" : undefined)),
  readdir: async (p) =>
    (await fsp.readdir(expand(p), { withFileTypes: true })).map((d) => ({
      name: d.name,
      isFile: d.isFile(),
      isDirectory: d.isDirectory(),
      isSymbolicLink: d.isSymbolicLink(),
    })),
  stat: async (p) => statOut(await fsp.stat(expand(p))),
  lstat: async (p) => statOut(await fsp.lstat(expand(p))),
  exists: async (p) => {
    try {
      await fsp.access(expand(p));
      return true;
    } catch {
      return false;
    }
  },
  mkdir: async (p, o) => {
    await fsp.mkdir(expand(p), { recursive: !!(o && o.recursive) });
  },
  rm: (p, o) => fsp.rm(expand(p), { recursive: !!(o && o.recursive), force: !!(o && o.force) }),
  rmdir: (p) => fsp.rmdir(expand(p)),
  rename: (a, b) => fsp.rename(expand(a), expand(b)),
  // a clone on APFS: instant, takes no extra space, and keeps the download address (xattrs)
  // never over an existing file (COPYFILE_EXCL): a name that appeared meanwhile isn't overwritten
  copyFile: (a, b) => fsp.copyFile(expand(a), expand(b), fs.constants.COPYFILE_FICLONE | fs.constants.COPYFILE_EXCL),
  realpath: (p) => fsp.realpath(expand(p)),
};
handle("fs", (op, ...args) => {
  if (!Object.hasOwn(FS, op)) throw Object.assign(new Error("Unknown file call: " + op), { code: "EINVAL" });
  return FS[op](...args);
});

/* ---------------------------------------------------------------- processes
   The page picks the id, so it can listen before the first byte arrives. */
const procs = new Map();
handle("spawn", (id, cmd, args, opts = {}) => {
  let child;
  try {
    child = spawn(expand(cmd), Array.isArray(args) ? args.map(String) : [], {
      cwd: opts.cwd ? expand(opts.cwd) : undefined,
      // never through a shell, and with Sorta's own environment: the page names a program and its arguments
      env: { ...process.env, PATH },
      shell: false,
    });
  } catch (e) {
    setImmediate(() => send("proc", id, "error", { message: e.message, code: e.code || "" }));
    return true;
  }
  procs.set(id, child);
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (c) => send("proc", id, "stdout", c));
  child.stderr.on("data", (c) => send("proc", id, "stderr", c));
  child.stdin.on("error", () => {});
  child.on("error", (e) => send("proc", id, "error", { message: e.message, code: e.code || "" }));
  child.on("exit", (code, sig) => send("proc", id, "exit", code, sig));
  child.on("close", (code, sig) => {
    procs.delete(id);
    send("proc", id, "close", code, sig);
  });
  return true;
});
handle("stdin", (id, data, end) => {
  const c = procs.get(id);
  if (!c) return false;
  if (data != null) c.stdin.write(data);
  if (end) c.stdin.end();
  return true;
});
handle("kill", (id, sig) => {
  const c = procs.get(id);
  if (!c) return false;
  return c.kill(["SIGTERM", "SIGKILL", "SIGINT", "SIGHUP"].includes(sig) ? sig : "SIGTERM");
});

/* ---------------------------------------------------------------- system */
handle("os", (k) => {
  const info = {
    platform: process.platform,
    arch: process.arch,
    homedir: HOME,
    tmpdir: os.tmpdir(),
    hostname: os.hostname(),
    username: os.userInfo().username,
    release: os.release(),
    cpus: os.cpus().length,
    totalmem: os.totalmem(),
    uptime: os.uptime(),
  };
  return k === "info" ? info : info[k];
});
handle("shell", async (op, p) => {
  if (op === "trashItem") return shell.trashItem(expand(p));
  if (op === "showItemInFolder") return shell.showItemInFolder(expand(p));
  if (op === "openPath") {
    const err = await shell.openPath(expand(p));
    if (err) throw new Error(err);
    return;
  }
  if (op === "openExternal") {
    if (!/^(https:|x-apple\.systempreferences:)/.test(String(p))) throw new Error("Only https links open");
    return shell.openExternal(String(p));
  }
  throw new Error("Unknown shell call: " + op);
});
handle("notify", (body) => {
  if (!Notification.isSupported()) return false;
  new Notification({ title: "Sorta", body: String(body || "").slice(0, 300), silent: false }).show();
  return true;
});
handle("window", (op, o = {}) => {
  if (op === "show") {
    showWindow();
    return true;
  }
  if (op === "place") {
    const w = Math.max(WIN_OPTS.minWidth, Math.round(o.width || 1160)),
      hh = Math.max(WIN_OPTS.minHeight, Math.round(o.height || 780));
    win.setSize(w, hh);
    win.center();
    return { width: w, height: hh };
  }
  if (op === "getOptions") return { options: { ...WIN_OPTS }, applied: { ...WIN_OPTS } };
  if (op === "setOptions") return true;
  throw new Error("Unknown window call: " + op);
});
handle("dock", (op, v) => {
  if (!app.dock) return false;
  if (op === "setBadge") {
    app.dock.setBadge(String(v || ""));
    return true;
  }
  if (op === "setIcon") {
    const img = nativeImage.createFromDataURL(String(v));
    if (!img.isEmpty()) app.dock.setIcon(img);
    return { written: !img.isEmpty() };
  }
  return false;
});
handle("tray", (op, o = {}) => {
  if (op === "remove") {
    if (tray) {
      tray.destroy();
      tray = null;
    }
    return true;
  }
  let img = nativeImage.createEmpty();
  if (o.icon) {
    const raw = nativeImage.createFromDataURL(String(o.icon));
    img = nativeImage.createFromBuffer(raw.toPNG(), { scaleFactor: Math.max(1, raw.getSize().width / 18) });
    img.setTemplateImage(o.iconIsTemplate !== false);
  }
  if (!tray) tray = new Tray(img);
  else tray.setImage(img);
  tray.setToolTip("Sorta" + (o.toolTip ? "\n" + String(o.toolTip).slice(0, 100) : ""));
  if (o.title != null) tray.setTitle(String(o.title).slice(0, 30));
  const item = (m) =>
    m.type === "separator"
      ? { type: "separator" }
      : {
          label: String(m.label || ""),
          type: m.type === "checkbox" ? "checkbox" : "normal",
          enabled: m.enabled !== false,
          checked: !!m.checked,
          click: m.id != null ? () => send("tray", m.id) : undefined,
          submenu: Array.isArray(m.submenu) ? m.submenu.map(item) : undefined,
        };
  const menu = Array.isArray(o.menu) ? o.menu.map(item) : [];
  menu.push(
    { type: "separator" },
    {
      label: "Quit Sorta",
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  );
  tray.setContextMenu(Menu.buildFromTemplate(menu));
  return true;
});
handle("login", (op, on) => {
  if (op === "get") return app.getLoginItemSettings().openAtLogin;
  app.setLoginItemSettings({ openAtLogin: !!on });
  return app.getLoginItemSettings().openAtLogin;
});
handle("privacy", (pane) =>
  shell.openExternal("x-apple.systempreferences:com.apple.preference.security?" + (pane || "Privacy_AllFiles")),
);
handle("info", () => ({
  version: app.getVersion(),
  personal: !!FLAVOR.personal,
  packaged: app.isPackaged,
  arch: process.arch,
  dataDir: DATA,
}));

/* ---------------------------------------------------------------- updates (mac/updater.js) */
let swapping = false;
handle("update", async (op, arg) => {
  if (op === "state") return updater.state();
  if (op === "check") return updater.check();
  if (op === "download") return updater.download();
  if (op === "setAuto") return updater.setAuto(arg);
  if (op === "release") {
    const st = updater.state();
    return shell.openExternal((st.latest && st.latest.url) || `https://github.com/${REPO}/releases/latest`);
  }
  if (op === "install") {
    if (!updater.installNow()) throw new Error("The update isn't ready to install.");
    swapping = true;
    quitting = true;
    setTimeout(() => app.quit(), 200);
    return true;
  }
  throw new Error("Unknown update call: " + op);
});

/* First start of the Mac app on a Mac that ran the Sorta artifact: copy its rules, history and
   dictation key from ~/.sorta, once. ~/.sorta itself is left exactly as it was. */
function copyOldData() {
  if (fs.existsSync(path.join(DATA, "state.json")) || !fs.existsSync(path.join(OLD_DATA, "state.json"))) return;
  fs.mkdirSync(DATA, { recursive: true });
  const copied = [];
  for (const f of ["state.json", "groq-auth", "read-cache.json", "ai.json", "secrets.json"]) {
    const from = path.join(OLD_DATA, f),
      to = path.join(DATA, f);
    if (!fs.existsSync(from) || fs.existsSync(to)) continue;
    try {
      fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE);
      if (f === "groq-auth" || f === "secrets.json") fs.chmodSync(to, 0o600);
      copied.push(f);
    } catch (e) {
      console.error("Couldn't copy " + f + ": " + e.message);
    }
  }
  fs.writeFileSync(
    path.join(DATA, "copied-from-dot-sorta.txt"),
    `On ${new Date().toISOString()} Sorta copied ${copied.join(", ")} from ~/.sorta, where the Sorta artifact keeps its data. ~/.sorta was not changed.\n`,
  );
}

/* ---------------------------------------------------------------- AI providers (mac/llm.js) */
secrets.setup(DATA);
dictation.setup(DATA);
llm.setup({ dataDir: DATA, personal: !!FLAVOR.personal, env: { ...process.env, PATH } });
handle("llm", (reqId, req) => llm.call(reqId, req));
handle("llmAbort", (reqId) => llm.abort(reqId));
handle("ai", (op, ...args) => llm.manage(op, ...args));
handle("dictation", (op, a, b) => {
  if (op === "status") return dictation.status();
  if (op === "setKey") return dictation.setKey(a);
  if (op === "transcribe") return dictation.transcribe(a, b);
  throw new Error("Unknown dictation call: " + op);
});

/* ---------------------------------------------------------------- window */
function showWindow() {
  if (!win || win.isDestroyed()) {
    createWindow(true);
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  app.focus({ steal: true });
}

function createWindow(show) {
  win = new BrowserWindow({
    width: 1160,
    height: 780,
    minWidth: WIN_OPTS.minWidth,
    minHeight: WIN_OPTS.minHeight,
    show: false,
    title: "Sorta",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 20 },
    backgroundColor: "#e9edf2",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.loadFile(path.join(__dirname, "app", "index.html"));
  win.once("ready-to-show", () => {
    if (show) win.show();
  });
  // the page is our own file; nothing else loads in this window
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (url === win.webContents.getURL()) return;
    e.preventDefault();
    if (/^https:\/\//.test(url)) shell.openExternal(url);
  });
  // closing the window keeps Sorta sorting in the menu bar; Quit stops it
  win.on("close", (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  win.on("closed", () => {
    win = null;
  });
  if (process.env.SORTA_SELFTEST && !app.isPackaged) selfTest(process.env.SORTA_SELFTEST);
}

/* Development only (never in the installed app): SORTA_SELFTEST=<dir> runs the steps in <dir>/steps.json (JavaScript run in
   the page, each awaited), saves a screenshot after each and the results in <dir>/result.json,
   then quits. Run it with HOME pointed at a scratch folder so no real files are touched. */
function selfTest(dir) {
  const out = { console: [], steps: [] };
  win.webContents.on("console-message", (e) => out.console.push(`${e.level}: ${e.message}`.slice(0, 500)));
  win.webContents.once("did-finish-load", async () => {
    let steps = [];
    try {
      steps = JSON.parse(fs.readFileSync(path.join(dir, "steps.json"), "utf8"));
    } catch (e) {
      out.error = e.message;
    }
    await new Promise((r) => setTimeout(r, 2500));
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      try {
        out.steps.push({ name: s.name, value: await win.webContents.executeJavaScript(`(async () => { ${s.js} })()`) });
      } catch (e) {
        out.steps.push({ name: s.name, error: String((e && e.message) || e) });
      }
      await new Promise((r) => setTimeout(r, s.wait || 700));
      try {
        fs.writeFileSync(
          path.join(dir, `${String(i).padStart(2, "0")}-${s.name}.png`),
          (await win.webContents.capturePage()).toPNG(),
        );
      } catch {}
    }
    fs.writeFileSync(path.join(dir, "result.json"), JSON.stringify(out, null, 2));
    quitting = true;
    app.quit();
  });
}

function appMenu() {
  const settings = {
    label: "Settings…",
    accelerator: "Cmd+,",
    click: () => {
      showWindow();
      send("menu", "settings");
    },
  };
  const updates = {
    label: "Check for Updates…",
    click: () => {
      showWindow();
      send("menu", "updates");
    },
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Sorta",
        submenu: [
          { role: "about" },
          updates,
          { type: "separator" },
          settings,
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          {
            label: "Quit Sorta",
            accelerator: "Cmd+Q",
            click: () => {
              quitting = true;
              app.quit();
            },
          },
        ],
      },
      { role: "editMenu" },
      {
        label: "View",
        submenu: [
          ...(app.isPackaged ? [] : [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }]),
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
    ]),
  );
}

app.whenReady().then(async () => {
  appMenu();
  try {
    copyOldData();
  } catch (e) {
    console.error("Couldn't copy ~/.sorta: " + e.message);
  }
  await fsp.mkdir(path.join(DATA, "tmp"), { recursive: true }).catch(() => {});
  await dictation.migrateKeyFile().catch((e) => console.error("Couldn't move the Groq key: " + e.message));
  // the microphone is the only device the page asks for (dictation)
  session.defaultSession.setPermissionRequestHandler(async (wc, perm, cb, details) => {
    if (perm === "media" && (details.mediaTypes || []).every((t) => t === "audio")) {
      const ok =
        systemPreferences.getMediaAccessStatus("microphone") === "granted" ||
        (await systemPreferences.askForMediaAccess("microphone"));
      cb(!!ok);
      return;
    }
    cb(perm === "notifications" || perm === "clipboard-sanitized-write");
  });
  session.defaultSession.setPermissionCheckHandler(
    (wc, perm) => perm === "media" || perm === "notifications" || perm === "clipboard-sanitized-write",
  );
  const atLogin = app.getLoginItemSettings().wasOpenedAtLogin;
  createWindow(!atLogin);
  if (REPO)
    updater
      .setup({
        app,
        dataDir: DATA,
        repo: REPO,
        personal: !!FLAVOR.personal,
        certSha1: (require("./package.json").sortaUpdates || {}).certSha1,
        emit: (st) => send("update", st),
      })
      .catch((e) => console.error("Updates: " + e.message));
});
app.on("activate", () => showWindow());
app.on("before-quit", () => {
  quitting = true;
  // automatic updates: a downloaded version goes in place when Sorta quits
  if (!swapping && REPO) {
    try {
      swapping = updater.installOnQuit();
    } catch (e) {
      console.error("Update on quit: " + e.message);
    }
  }
  updater.stop();
  for (const c of procs.values()) {
    try {
      c.kill("SIGTERM");
    } catch {}
  }
  llm.abortAll();
});
app.on("window-all-closed", () => {}); // keep running in the menu bar
