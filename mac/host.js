/* Sorta for Mac: builds the artifact runtime's window.claude.use("desktop" | "sample") on top of
   window.sortaHost (mac/preload.js), so app.js and io.js run unchanged. Inlined into the page
   before them by build.mjs; does nothing when sortaHost is missing (the artifact build). */
(() => {
  const H = window.sortaHost;
  if (!H) return;

  // every host call answers {ok, value} or {ok: false, error: {code, message}}
  const unwrap = (r) => {
    if (r && r.ok) return r.value;
    const e = new Error((r && r.error && r.error.message) || "Something went wrong");
    e.code = (r && r.error && r.error.code) || "";
    throw e;
  };
  const via =
    (fn) =>
    (...args) =>
      fn(...args).then(unwrap);
  const fsCall = via(H.fs);

  /* ---------------------------------------------------------------- processes */
  const procs = new Map();
  let procSeq = 0;
  H.onProc((id, type, a, b) => {
    const p = procs.get(id);
    if (!p) return;
    if (type === "stdout" || type === "stderr") {
      for (const f of p.ls[type]) f(a);
      return;
    }
    if (type === "error") {
      const e = new Error(a && a.message);
      e.code = a && a.code;
      for (const f of p.ls.error) f(e);
      return;
    }
    if (type === "exit") {
      for (const f of p.ls.exit) f(a, b);
      return;
    }
    if (type === "close") {
      procs.delete(id);
      for (const f of p.ls.close) f(a, b);
    }
  });
  function spawn(cmd, args, opts) {
    const id = "p" + ++procSeq + "-" + Math.random().toString(36).slice(2, 7);
    const ls = { stdout: [], stderr: [], error: [], exit: [], close: [] };
    procs.set(id, { ls });
    const started = H.spawn(id, cmd, args || [], opts || {}).then(unwrap);
    started.catch((e) => {
      for (const f of ls.error) f(e);
    });
    const after = (fn) => started.then(fn);
    return {
      pid: Promise.resolve(null),
      stdout: {
        on: (ev, f) => {
          if (ev === "data") ls.stdout.push(f);
        },
      },
      stderr: {
        on: (ev, f) => {
          if (ev === "data") ls.stderr.push(f);
        },
      },
      stdin: {
        write: (data) => after(() => H.stdin(id, String(data), false).then(unwrap)),
        end: () => after(() => H.stdin(id, null, true).then(unwrap)),
      },
      on: (ev, f) => {
        if (ls[ev]) ls[ev].push(f);
      },
      kill: (sig) => after(() => H.kill(id, sig || "SIGTERM").then(unwrap)),
    };
  }

  /* ---------------------------------------------------------------- menu bar item */
  const trayClicks = new Map();
  H.onTray((id) => {
    const f = trayClicks.get(id);
    if (f) f();
  });
  const trayItems = (items, pre) =>
    (items || []).map((m, i) => {
      const id = pre + "." + i;
      if (typeof m.click === "function") trayClicks.set(id, m.click);
      return {
        label: m.label,
        type: m.type,
        enabled: m.enabled,
        checked: m.checked,
        id: m.click ? id : null,
        submenu: m.submenu ? trayItems(m.submenu, id) : undefined,
      };
    });

  /* ---------------------------------------------------------------- desktop */
  const granted = {
    "full-access": "granted",
    notifications: "granted",
    "menu-bar": "granted",
    overlay: "unavailable",
    shortcuts: "unavailable",
  };
  const desktop = {
    fs: {
      readFile: (p, enc) => fsCall("readFile", p, enc),
      writeFile: (p, d, enc) => fsCall("writeFile", p, d, enc),
      appendFile: (p, d, enc) => fsCall("appendFile", p, d, enc),
      readdir: (p) => fsCall("readdir", p),
      stat: (p) => fsCall("stat", p),
      lstat: (p) => fsCall("lstat", p),
      exists: (p) => fsCall("exists", p),
      mkdir: (p, o) => fsCall("mkdir", p, o),
      rm: (p, o) => fsCall("rm", p, o),
      rmdir: (p) => fsCall("rmdir", p),
      rename: (a, b) => fsCall("rename", a, b),
      copyFile: (a, b) => fsCall("copyFile", a, b),
      realpath: (p) => fsCall("realpath", p),
    },
    childProcess: { spawn },
    os: Object.fromEntries(
      [
        "platform",
        "arch",
        "info",
        "release",
        "hostname",
        "homedir",
        "tmpdir",
        "username",
        "cpus",
        "totalmem",
        "uptime",
      ].map((k) => [k, () => H.os(k).then(unwrap)]),
    ),
    shell: {
      openPath: (p) => H.shell("openPath", p).then(unwrap),
      showItemInFolder: (p) => H.shell("showItemInFolder", p).then(unwrap),
      trashItem: (p) => H.shell("trashItem", p).then(unwrap),
    },
    notification: { show: (o) => H.notify(o && o.body).then(unwrap) },
    window: {
      show: () => H.window("show").then(unwrap),
      place: (o) => H.window("place", o).then(unwrap),
      getOptions: () => H.window("getOptions").then(unwrap),
      setOptions: (o) => H.window("setOptions", o).then(unwrap),
    },
    app: {
      dock: {
        setIcon: (url) => H.dock("setIcon", url).then(unwrap),
        setBadge: (t) => H.dock("setBadge", t).then(unwrap),
      },
    },
    Menu: { setApplicationMenu: async () => true }, // the Mac app sets its own menus
    tray: {
      set: (o) => {
        trayClicks.clear();
        return H.tray("set", { ...o, click: undefined, menu: trayItems(o.menu, "t") }).then(unwrap);
      },
      remove: () => H.tray("remove").then(unwrap),
    },
    permissions: {
      state: async (name) => (name ? granted[name] || "unavailable" : { ...granted }),
      request: async () => ({ ...granted }),
      manage: () => H.privacy("Privacy_AllFiles").then(unwrap),
    },
    // extras only the Mac app has; app.js checks for desktop.host
    host: {
      info: () => H.info().then(unwrap),
      login: { get: () => H.login("get").then(unwrap), set: (on) => H.login("set", !!on).then(unwrap) },
      openExternal: (url) => H.shell("openExternal", url).then(unwrap),
      privacy: (pane) => H.privacy(pane).then(unwrap),
      onMenu: (fn) => H.onMenu(fn),
      dictation: {
        status: () => H.dictation("status").then(unwrap),
        setKey: (key) => H.dictation("setKey", key).then(unwrap),
        transcribe: (file, o) => H.dictation("transcribe", file, o).then(unwrap),
      },
      ai: {
        get: () => H.ai("get").then(unwrap),
        set: (c) => H.ai("set", c).then(unwrap),
        setKey: (name, key) => H.ai("setKey", name, key).then(unwrap),
        claudeStatus: () => H.ai("claudeStatus").then(unwrap),
        claudeLogin: () => H.ai("claudeLogin").then(unwrap),
        test: () => H.ai("test").then(unwrap),
      },
      update: {
        state: () => H.update("state").then(unwrap),
        check: () => H.update("check").then(unwrap),
        download: () => H.update("download").then(unwrap),
        install: () => H.update("install").then(unwrap),
        setAuto: (on) => H.update("setAuto", !!on).then(unwrap),
        openRelease: () => H.update("release").then(unwrap),
        on: (fn) => H.onUpdate(fn),
      },
    },
  };

  /* ---------------------------------------------------------------- sample (AI) */
  const toB64 = (blob) =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
  let reqSeq = 0;
  async function sample(input, opts = {}) {
    if (opts.signal && opts.signal.aborted) throw Object.assign(new Error("Stopped."), { code: "cancelled" });
    const list = opts.images ? (opts.images instanceof Blob ? [opts.images] : Array.from(opts.images)) : [];
    const images = [];
    for (const b of list.slice(0, 4)) {
      const type = IMAGE_TYPES.includes(b.type) ? b.type : "image/png";
      images.push({ type, data: await toB64(b) });
    }
    const id = "r" + ++reqSeq + "-" + Date.now();
    const onAbort = () => {
      H.llmAbort(id);
    };
    if (opts.signal) opts.signal.addEventListener("abort", onAbort, { once: true });
    try {
      const r = unwrap(
        await H.llm(id, {
          input,
          images,
          model: opts.model,
          modelTier: opts.modelTier,
          effort: opts.effort,
          purpose: opts.purpose,
        }),
      );
      if (opts.onText) {
        try {
          opts.onText({ text: r.text, delta: r.text });
        } catch {}
      }
      return { text: r.text, truncated: !!r.truncated };
    } finally {
      if (opts.signal) opts.signal.removeEventListener("abort", onAbort);
    }
  }
  // the answer as JSON: the whole text, or the JSON inside it (a ``` block, or the outermost {…} / […])
  function parseJson(text) {
    const t = String(text || "").trim();
    const tries = [t];
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
    if (fence) tries.push(fence[1].trim());
    const a = t.indexOf("{"),
      b = t.lastIndexOf("}");
    if (a >= 0 && b > a) tries.push(t.slice(a, b + 1));
    const c = t.indexOf("["),
      d = t.lastIndexOf("]");
    if (c >= 0 && d > c) tries.push(t.slice(c, d + 1));
    for (const s of tries) {
      try {
        return JSON.parse(s);
      } catch {}
    }
    throw Object.assign(new Error("The answer wasn't valid JSON."), { code: "invalid_json", text: t.slice(0, 500) });
  }
  sample.json = async (input, opts) => parseJson((await sample(input, opts)).text);
  sample.limits = async () => ({
    inputBytes: 4 * 1048576,
    images: { maxCount: 4, maxBytes: 5 * 1048576, mediaTypes: IMAGE_TYPES },
    modelTiers: ["quick", "default", "complex"],
  });

  window.claude = { use: async (name) => (name === "desktop" ? desktop : name === "sample" ? sample : null) };
})();
