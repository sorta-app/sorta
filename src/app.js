/* Sorta app: state, watcher, sorting, Claude, dictation, and the UI. */
(function () {
  "use strict";
  const E = window.SortaEngine;
  const IO = window.SortaIO;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const uniq = (a) => [...new Set(a)];
  const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);

  // ------------------------------------------------------------------ dom helper
  const PROPS = new Set(["value", "checked", "disabled", "hidden", "selected", "tabIndex", "htmlFor", "type", "rows"]);
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) for (const k in props) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k === "style") el.setAttribute("style", v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (PROPS.has(k)) el[k] = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
    return el;
  }
  const svg = (paths, vb = "0 0 24 24") => {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", vb); s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor");
    s.setAttribute("stroke-width", "2"); s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round"); s.setAttribute("aria-hidden", "true");
    s.innerHTML = paths; // static, authored here
    return s;
  };
  const ICON = {
    up: '<path d="m6 15 6-6 6 6"/>', down: '<path d="m6 9 6 6 6-6"/>', grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3"/>', edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>', pause: '<path d="M8 5v14M16 5v14"/>', play: '<path d="M7 5l12 7-12 7z"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>', eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  };

  function fmtSize(b) {
    if (!(b >= 0)) return "";
    if (b < 1024) return b + " B";
    const u = ["KB", "MB", "GB", "TB"]; let i = -1;
    do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1);
    return (b >= 100 ? Math.round(b) : b.toFixed(1).replace(/\.0$/, "")) + " " + u[i];
  }
  function fmtAgo(t) {
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return Math.round(s / 60) + " min ago";
    if (s < 86400) return Math.round(s / 3600) + " h ago";
    return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  const fmtTime = (t) => new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  function dayLabel(t) {
    const d = new Date(t), today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return "Today";
    if (d.toDateString() === y.toDateString()) return "Yesterday";
    return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  }
  function folderName(f) { const s = String(f).replace(/\/+$/, ""); return s === "~" ? "Home" : s.slice(s.lastIndexOf("/") + 1) || s; }
  function extBadge(name, cls = "") {
    const e = E.extOf(name);
    return h("span", { class: "ext " + cls, "data-k": E.kindOf(name) || (E.isArchiveName(name) ? "archive" : "") }, e ? e.slice(0, 5) : "file");
  }
  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

  // ------------------------------------------------------------------ state
  const DEFAULT_SETTINGS = {
    interval: 3, notify: true, groqModel: "whisper-large-v3-turbo", groqLang: "", micName: "", autoAsk: false, autoCap: 100, autoDay: "", autoCount: 0, trashCopies: false, watched: ["~/Downloads"], placed: false,
    claudeDraft: "claude-sonnet-5-5", claudeRead: "claude-sonnet-5-5", claudeEffort: "",
  };
  /* Models a page may ask for; each falls back to its tier if the viewer can't use it. */
  const MODELS = [
    { id: "inherit", label: "Same model as my Claude chat", tier: "inherit" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 · fastest", tier: "quick" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 · balanced", tier: "default" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5 · most capable", tier: "complex" },
    { id: "claude-fable-5-2", label: "Claude Fable 5.2", tier: "complex" },
  ];
  /* Options for a Claude call: "draft" (writing rules and prompts) or "read" (deciding about files). */
  function claudeOpts(kind) {
    const id = kind === "read" ? S.settings.claudeRead : S.settings.claudeDraft;
    const m = MODELS.find((x) => x.id === id) || MODELS[2];
    const o = {};
    if (m.tier === "inherit") o.modelTier = S.modelTiers.includes("inherit") ? "inherit" : "default";
    else { o.modelTier = m.tier; o.model = m.id; }
    if (S.settings.claudeEffort) o.effort = S.settings.claudeEffort;
    if (S.host) o.purpose = kind; // the Mac app's OpenAI-compatible provider has a model per job
    return o;
  }
  /* The name the UI gives whoever answers: Claude in the artifact and with the Claude providers of
     the Mac app, "AI" when the Mac app talks to an OpenAI-compatible server. */
  function AI() { return S.host && S.aiCfg && S.aiCfg.provider === "openai" ? "AI" : "Claude"; }
  function applyAiName() {
    E.setAiName(AI());
    for (const el of $$(".ai-name")) el.textContent = AI();
  }
  function usageNote() {
    const p = S.host ? (S.aiCfg && S.aiCfg.provider) || "anthropic" : "";
    if (p === "anthropic") return "It's billed to your Anthropic API key.";
    if (p === "claude-code") return "It counts toward the Claude plan that Claude Code is signed in with.";
    if (p === "openai") return "It goes to the server set under AI provider in Settings.";
    return "It uses your Claude plan's usage limits, the way chat messages do.";
  }
  const quickOpts = () => (S.host ? { modelTier: "quick", purpose: "quick" } : { modelTier: "quick" });
  const S = {
    mode: "demo", io: null, desktop: null, sample: null, ready: false, modelTiers: [],
    rules: [], activity: [], arrivals: [], known: {}, skip: {}, waiting: [], ai: {}, settings: clone(DEFAULT_SETTINGS), actTab: "sorted",
    paused: false, folderErr: {}, ask: null, askPlan: null, subfolders: {}, lastTick: 0, view: "rules", groq: { saved: false, tail: "" },
    images: false,
  };
  const fileKey = (folder, f) => folder + "/" + f.name + ":" + (f.size || 0);

  const Store = {
    path: () => S.io.dataDir + "/state.json",
    async load() {
      if (S.mode !== "app") return false;
      try {
        const j = JSON.parse(await S.io.readText(Store.path()));
        S.rules = (j.rules || []).map((r) => E.normalizeRule(r).rule);
        S.activity = Array.isArray(j.activity) ? j.activity.slice(0, 500) : [];
        S.arrivals = Array.isArray(j.arrivals) ? j.arrivals.slice(0, 300) : [];
        S.known = j.known && typeof j.known === "object" ? j.known : {};
        S.skip = j.skip && typeof j.skip === "object" ? j.skip : {};
        S.waiting = Array.isArray(j.waiting) ? j.waiting : [];
        S.ai = j.ai && typeof j.ai === "object" ? j.ai : {};
        S.settings = { ...clone(DEFAULT_SETTINGS), ...(j.settings || {}) };
        S.paused = !!j.paused;
        S.subfolders = j.subfolders && typeof j.subfolders === "object" ? j.subfolders : {};
        for (const r of S.rules) memSeed(r); // subfolders older versions kept in the rules themselves
        if (!S.settings.answersRecovered) { recoverNoAnswers(); S.settings.answersRecovered = 1; }
        pruneWaiting();
        return true;
      } catch (e) {
        if (!/ENOENT/.test(e.message)) toast("Sorta couldn't read its saved rules: " + e.message, { err: true });
        return false;
      }
    },
    save: debounce(async () => {
      if (S.mode !== "app") return;
      // Claude's answers are kept for the files still waiting, and for the files Claude answered
      // (newest 8,000): a file Claude said no to stays where it is and must not be asked about again
      const aiKeys = new Set(S.waiting.map((w) => w.key));
      const ai = {};
      for (const k in S.ai) if (aiKeys.has(k)) ai[k] = S.ai[k];
      Object.keys(S.ai).filter((k) => !aiKeys.has(k) && S.ai[k] && S.ai[k]._t).sort((x, y) => S.ai[y]._t - S.ai[x]._t).slice(0, 8000).forEach((k) => { ai[k] = S.ai[k]; });
      const payload = { v: 1, rules: S.rules, activity: S.activity.slice(0, 500), arrivals: S.arrivals.slice(0, 300), known: S.known, skip: S.skip, waiting: S.waiting, ai, settings: S.settings, paused: S.paused, subfolders: S.subfolders };
      try { await S.io.writeText(Store.path(), JSON.stringify(payload)); }
      catch (e) { setStatus("Couldn't save: " + e.message); }
    }, 400),
  };
  const save = () => Store.save();

  /* Versions before 15 forgot Claude's answer once a file left Waiting, so a file Claude said no to
     came back the next time Sorta looked at existing files. Those answers are still in the arrivals
     log ("Claude said no"); this puts them back, once. */
  function recoverNoAnswers() {
    let n = 0;
    for (const a of S.arrivals) {
      const no = (a.reasons || []).find((x) => /^(Claude|AI) said no/.test(x.why || ""));
      if (a.result !== "none" || !no) continue;
      const rule = S.rules.find((r) => r.name === no.rule && r.folder === a.folder);
      if (!rule) continue;
      const key = fileKey(a.folder, { name: a.name, size: a.size });
      const qs = E.aiQuestions(rule);
      if (!qs.length) continue;
      const ans = (S.ai[key] = S.ai[key] || {});
      for (const q of qs) if (!(E.aiKey(q) in ans)) ans[E.aiKey(q)] = false;
      ans._t = ans._t || a.t || Date.now();
      const before = S.waiting.length;
      S.waiting = S.waiting.filter((w) => !(w.key === key && w.ruleId === rule.id));
      n += before - S.waiting.length;
    }
    S.recovered = n;
  }
  /* Files wait only for rules that are on. */
  function pruneWaiting() {
    const before = S.waiting.length;
    S.waiting = S.waiting.filter((w) => S.rules.some((r) => r.id === w.ruleId && r.on));
    return before - S.waiting.length;
  }

  // ------------------------------------------------------------------ boot
  async function boot() {
    drawMark($("#brandMark"), 48);
    $("#draftKbd").textContent = isMac ? "⌘ ↵" : "Ctrl ↵";
    wireStatic();
    const cl = window.claude;
    const [desktop, sample] = cl && cl.use ? await Promise.all([cl.use("desktop").catch(() => null), cl.use("sample").catch(() => null)]) : [null, null];
    S.desktop = desktop;
    // the Mac app (mac/host.js) adds desktop.host: its AI provider settings, login item and menus
    S.host = (desktop && desktop.host) || null;
    if (S.host) {
      S.hostInfo = await S.host.info().catch(() => ({}));
      S.aiCfg = await S.host.ai.get().catch(() => null);
      S.host.onMenu((what) => {
        if (what === "settings" && S.ready) setView("settings");
        if (what === "updates" && S.ready) { setView("settings"); $("#updCard")?.scrollIntoView({ block: "center", behavior: "smooth" }); S.host.update.check().catch(() => {}); }
      });
      S.update = await S.host.update.state().catch(() => null);
      S.host.update.on((st) => {
        const was = S.update && S.update.status;
        S.update = st;
        paintUpdates();
        if (st.status === "ready" && was !== "ready" && st.latest)
          toast(`Sorta ${st.latest.version} is downloaded.${st.auto ? " It goes in when you quit Sorta." : ""}`, { action: "Restart now", onAction: () => S.host.update.install().catch((e) => toast(e.message, { err: true })), ms: 15000 });
      });
      applyAiName();
    }
    S.sample = sample || (cl ? null : mockSample());
    if (S.sample && S.sample.limits) {
      const lim = await S.sample.limits().catch(() => null);
      S.images = !!(lim && lim.images);
      S.maxImages = (lim && lim.images && Number(lim.images.maxCount)) || 4;
      S.modelTiers = (lim && lim.modelTiers) || [];
    }

    if (desktop && desktop.fs) {
      S.mode = "app";
      document.documentElement.classList.add("is-app");
      setupWindow();
      const st = await desktop.permissions.state().catch(() => ({}));
      if (st["full-access"] !== "granted") { showGate(st["full-access"] || "prompt"); return; }
      await startApp();
    } else {
      S.mode = "demo";
      document.documentElement.classList.add("is-demo");
      await startDemo();
    }
  }

  async function startApp() {
    $("#gate").hidden = true;
    S.io = IO.DesktopIO(S.desktop);
    try { await S.io.init(); } catch (e) { toast("Sorta couldn't start: " + e.message, { err: true }); return; }
    await Store.load();
    if (S.recovered) setTimeout(() => toast(`Sorta found ${AI()}'s earlier “no” for ${plural(S.recovered, "file")} and took them out of Waiting. Older versions forgot those answers.`, { ms: 12000 }), 1200);
    memScanAll().then((n) => { if (n) save(); });
    if (S.io.checkProcesses) await S.io.checkProcesses(watchedFolders()).catch(() => {});
    S.groq.saved = await S.io.exists(groqAuthPath()).catch(() => false);
    if (S.groq.saved) S.groq.tail = (await S.io.readText(groqAuthPath()).catch(() => "")).trim().slice(-4);
    S.ready = true;
    scheduleSummaries(4000);
    renderAll(true);
    setupTray();
    for (const r of S.rules) if (r.on && r.scope === "all") sweepQueue.add(r.folder);
    startWatcher();
  }

  async function startDemo() {
    S.io = IO.MockIO();
    await S.io.init();
    S.settings.watched = ["~/Downloads", "~/Desktop"];
    S.settings.interval = 1.5;
    for (const key of ["feeds", "ae", "psd", "invoices", "shots"]) {
      const p = E.PRESETS.find((x) => x.key === key);
      // the Invoices example also looks at files already there, so the demo shows one waiting for Claude
      const r = E.normalizeRule({ ...clone(p.rule), on: true, scope: key === "invoices" ? "all" : p.rule.scope }).rule;
      S.rules.push(r);
      if (r.scope === "all") sweepQueue.add(r.folder);
    }
    S.ready = true;
    scheduleSummaries(2500);
    renderDemoBanner();
    renderAll(true);
    startWatcher();
  }

  // ------------------------------------------------------------------ desktop window, icon, tray
  const WIN_OPTS = { titleBarStyle: "hiddenInset", dragHeight: 56, minWidth: 860, minHeight: 580 };
  async function setupWindow() {
    const d = S.desktop;
    d.app.dock.setIcon(iconPng(512)).catch(() => {});
    // the Edit menu is what makes Cmd+C / Cmd+V / Cmd+X work in the app's text fields
    d.Menu.setApplicationMenu([{ role: "editMenu" }, { role: "windowMenu" }]).catch(() => {});
    try {
      const cur = await d.window.getOptions();
      const same = Object.keys(WIN_OPTS).every((k) => cur.applied && cur.applied[k] === WIN_OPTS[k]);
      let last = 0; try { last = Number(localStorage.getItem("sorta-winopts") || 0); } catch {}
      if (!same && Date.now() - last > 20000) {
        try { localStorage.setItem("sorta-winopts", String(Date.now())); } catch {}
        await d.window.setOptions(WIN_OPTS);
      }
    } catch {}
  }
  async function placeOnce() {
    if (S.settings.placed || S.mode !== "app") return;
    S.settings.placed = true; save();
    S.desktop.window.place({ anchor: "center", width: 1160, height: 780 }).catch(() => {});
  }
  async function permState(name) {
    if (S.mode !== "app") return "unavailable";
    return S.desktop.permissions.state(name).catch(() => "unavailable");
  }
  let trayKey = "";
  async function setupTray() { placeOnce(); updateTray(); }
  async function updateTray() {
    if (S.mode !== "app") return;
    const n = S.waiting.length;
    S.desktop.app.dock.setBadge(n ? String(n) : "").catch(() => {});
    if ((await permState("menu-bar")) !== "granted") return;
    const key = [S.paused, n, AI()].join("|");
    if (key === trayKey) return;
    trayKey = key;
    S.desktop.tray.set({
      icon: trayPng(),
      toolTip: S.paused ? "Paused" : "Watching " + activeFolders().length + " folder(s)",
      menu: [
        { label: "Open Sorta", click: () => S.desktop.window.show().catch(() => {}) },
        { label: S.paused ? "Resume watching" : "Pause watching", click: () => togglePause() },
        { type: "separator" },
        { label: n ? `${n} file${n > 1 ? "s" : ""} waiting for ${AI()}` : "Nothing waiting", enabled: n > 0, click: () => { S.desktop.window.show().catch(() => {}); setView("waiting"); } },
      ],
    }).catch(() => { trayKey = ""; });
  }
  async function notify(body) {
    if (!S.settings.notify || S.mode !== "app") return;
    if ((await permState("notifications")) !== "granted") return;
    S.io.notify(body).catch(() => {});
  }

  // ---- icon: an amber folder on a deep blue squircle, three files fanning out of it, and a spark for "smart"
  function drawMark(canvas, size) {
    if (!canvas) return;
    canvas.width = canvas.height = size;
    paintIcon(canvas.getContext("2d"), size);
  }
  function iconPng(size) { const c = document.createElement("canvas"); c.width = c.height = size; paintIcon(c.getContext("2d"), size); return c.toDataURL("image/png"); }
  function trayPng() { const c = document.createElement("canvas"); c.width = c.height = 36; paintTray(c.getContext("2d"), 36); return c.toDataURL("image/png"); }
  function rr(g, x, y, w, hh, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + hh, r); g.arcTo(x + w, y + hh, x, y + hh, r); g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function squircle(g, cx, cy, r, n = 5) {
    g.beginPath();
    for (let i = 0; i <= 720; i++) {
      const t = (i / 720) * Math.PI * 2, c = Math.cos(t), sn = Math.sin(t);
      const x = cx + r * Math.sign(c) * Math.pow(Math.abs(c), 2 / n), y = cy + r * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / n);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.closePath();
  }
  function spark(g, cx, cy, r) {
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 - Math.PI / 2, rad = i % 2 ? r * 0.26 : r;
      const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.closePath();
  }
  function paintIcon(g, size) {
    const s = size / 1024; // drawn on a 1024 grid; shadows don't scale with the transform, so they get s by hand
    g.clearRect(0, 0, size, size);
    g.save(); g.scale(s, s);
    // body with a soft drop shadow
    g.save();
    g.shadowColor = "rgba(8,16,64,.45)"; g.shadowBlur = 44 * s; g.shadowOffsetY = 18 * s;
    squircle(g, 512, 500, 412);
    const bg = g.createLinearGradient(160, 80, 860, 940); bg.addColorStop(0, "#5b8bff"); bg.addColorStop(0.55, "#2f55e4"); bg.addColorStop(1, "#1b2a9e");
    g.fillStyle = bg; g.fill();
    g.restore();
    g.save(); squircle(g, 512, 500, 412); g.clip();
    const glow = g.createRadialGradient(300, 170, 20, 300, 170, 560); glow.addColorStop(0, "rgba(255,255,255,.38)"); glow.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = glow; g.fillRect(0, 0, 1024, 1024);
    const floor = g.createLinearGradient(0, 640, 0, 920); floor.addColorStop(0, "rgba(10,14,60,0)"); floor.addColorStop(1, "rgba(10,14,60,.35)");
    g.fillStyle = floor; g.fillRect(0, 640, 1024, 300);
    // folder back with its tab
    const back = g.createLinearGradient(0, 330, 0, 800); back.addColorStop(0, "#ffb347"); back.addColorStop(1, "#e7771a");
    g.fillStyle = back;
    rr(g, 206, 336, 236, 130, 42); g.fill();
    rr(g, 206, 396, 612, 400, 50); g.fill();
    // three files fanning out
    const card = (cx, cy, w, hh, deg, accent) => {
      g.save(); g.translate(cx, cy); g.rotate((deg * Math.PI) / 180);
      g.shadowColor = "rgba(20,24,80,.32)"; g.shadowBlur = 30 * s; g.shadowOffsetY = 10 * s;
      const p = g.createLinearGradient(0, -hh / 2, 0, hh / 2); p.addColorStop(0, "#ffffff"); p.addColorStop(1, "#e6ecfb");
      g.fillStyle = p; rr(g, -w / 2, -hh / 2, w, hh, 30); g.fill();
      g.shadowColor = "transparent";
      g.fillStyle = accent; rr(g, -w / 2 + 28, -hh / 2 + 30, w * 0.44, 28, 14); g.fill();
      g.fillStyle = "#cfd8ec";
      [0.78, 0.58, 0.68, 0.46].forEach((k, i) => { rr(g, -w / 2 + 28, -hh / 2 + 86 + i * 36, (w - 56) * k, 15, 7.5); g.fill(); });
      g.restore();
    };
    card(372, 430, 236, 300, -17, "#ff5c7a");
    card(664, 438, 236, 300, 15, "#8b6cff");
    card(522, 380, 248, 312, -1, "#1fd39b");
    // folder front, casting a soft shadow up onto the files
    g.save();
    g.shadowColor = "rgba(120,52,0,.45)"; g.shadowBlur = 34 * s; g.shadowOffsetY = -8 * s;
    const front = g.createLinearGradient(0, 540, 0, 812); front.addColorStop(0, "#ffd66b"); front.addColorStop(1, "#ffa21f");
    g.fillStyle = front; rr(g, 190, 540, 644, 276, 52); g.fill();
    g.restore();
    g.fillStyle = "rgba(255,255,255,.55)"; rr(g, 228, 552, 568, 9, 4.5); g.fill();
    g.fillStyle = "rgba(160,80,0,.22)"; rr(g, 432, 628, 160, 26, 13); g.fill();
    // the spark
    g.save();
    g.shadowColor = "rgba(255,255,255,.9)"; g.shadowBlur = 36 * s;
    g.fillStyle = "#ffffff"; spark(g, 806, 226, 70); g.fill();
    g.globalAlpha = 0.85; spark(g, 884, 330, 30); g.fill();
    g.restore();
    g.restore(); // clip
    g.restore();
  }
  /* Menu bar icon: black on transparent, which macOS recolors. */
  function paintTray(g, size) {
    const s = size / 256;
    g.clearRect(0, 0, size, size);
    g.save(); g.scale(s, s);
    g.strokeStyle = "#000"; g.fillStyle = "#000"; g.lineWidth = 17; g.lineJoin = "round";
    const card = (cx, cy, deg) => { g.save(); g.translate(cx, cy); g.rotate((deg * Math.PI) / 180); rr(g, -38, -52, 76, 104, 14); g.stroke(); g.restore(); };
    card(96, 98, -16); card(160, 96, 14);
    g.globalCompositeOperation = "destination-out"; rr(g, 20, 124, 216, 120, 24); g.fill();
    g.globalCompositeOperation = "source-over"; rr(g, 30, 138, 196, 96, 22); g.fill();
    g.restore();
  }

  // ------------------------------------------------------------------ permission gate
  function showGate(state) {
    const gate = $("#gate");
    gate.hidden = false;
    gate.replaceChildren();
    const c = h("canvas", { width: 112, height: 112 });
    drawMark(c, 112);
    const denied = state === "denied", unavailable = state === "unavailable";
    const btn = h("button", { class: "btn primary", type: "button" }, denied ? "Open Permissions" : "Allow access");
    const note = h("p", { class: "composer-note", hidden: true });
    btn.addEventListener("click", async () => {
      try {
        if (denied) { await S.desktop.permissions.manage(); }
        else { await S.desktop.permissions.request(["full-access", "notifications", "menu-bar"]); }
        const st = await S.desktop.permissions.state("full-access");
        if (st === "granted") await startApp();
        else { note.hidden = false; note.textContent = st === "denied" ? "Sorta needs access to your files to sort them. You can turn it on in Permissions." : "Access wasn't granted yet. Try again in a moment."; }
      } catch (e) { note.hidden = false; note.textContent = e.message; }
    });
    gate.append(h("div", { class: "gate-card" },
      c,
      h("h1", null, "Let Sorta look after your folders"),
      h("p", null, "Sorta watches the folders you choose and moves new files into subfolders of the same folder, following rules you write in plain words."),
      h("ul", null,
        h("li", null, "It reads file names, and for smart rules the start of a file or the list of what's inside an archive."),
        h("li", null, "It never moves anything outside the folder it watches. Every move is listed with an Undo."),
        h("li", null, `${AI()} reads a file only when a rule asks it to, and only after you press Ask ${AI()}.`)),
      unavailable ? h("p", null, "Your Claude desktop app didn't offer file access for this app. Check that you're signed in to the right organization, then reopen Sorta.") : null,
      h("div", { class: "row" }, btn),
      note));
  }

  // ------------------------------------------------------------------ watcher
  let watchTimer = null;
  function watchedFolders() { return uniq([...S.settings.watched, ...S.rules.map((r) => r.folder)]); }
  function activeFolders() { return uniq(S.rules.filter((r) => r.on).map((r) => r.folder)); }
  function isCandidate(e) {
    return e.isFile && !e.isSymbolicLink && !e.name.startsWith(".") && !E.isPartialName(e.name) && e.name !== "desktop.ini" && !e.name.startsWith("~$") && e.name !== "Thumbs.db";
  }
  let ageTimer = null;
  function startWatcher() {
    clearInterval(watchTimer);
    watchTimer = setInterval(tick, Math.max(1, S.settings.interval) * 1000);
    // files grow old while they sit there: age rules look again every half hour
    if (!ageTimer) ageTimer = setInterval(() => {
      for (const r of S.rules) if (r.on && r.scope === "all" && E.hasLeaf(r, "age")) sweepQueue.add(r.folder);
    }, 30 * 60e3);
    tick();
  }
  let ticking = false;
  const pending = {};
  async function tick() {
    if (ticking || !S.ready) return;
    if (S.paused) { setStatus("Paused"); return; }
    ticking = true;
    try {
      for (const f of activeFolders()) await scanFolder(f);
      for (const f of [...sweepQueue]) { sweepQueue.delete(f); await sweepFolder(f); }
      S.lastTick = Date.now();
      const n = activeFolders().length;
      setStatus(n ? `Watching ${n} folder${n > 1 ? "s" : ""}` : "No rules are on");
    } catch (e) { setStatus(e.message); }
    finally { ticking = false; }
  }
  async function scanFolder(folder) {
    let entries;
    try { entries = await S.io.list(folder); if (S.folderErr[folder]) { S.folderErr[folder] = ""; renderFolders(); } }
    catch (e) { if (!S.folderErr[folder]) { S.folderErr[folder] = e.message; renderFolders(); } return; }
    if (!S.known[folder]) { // first look: what's already here stays
      S.known[folder] = {};
      for (const e of entries) if (isCandidate(e)) S.known[folder][e.name] = 1;
      save();
      return;
    }
    const known = S.known[folder];
    const names = new Set(entries.map((e) => e.name));
    let changed = false;
    for (const n in known) if (!names.has(n)) { delete known[n]; changed = true; }
    const skip = S.skip[folder];
    if (skip) for (const n in skip) if (!names.has(n)) { delete skip[n]; changed = true; }
    const pend = (pending[folder] = pending[folder] || {});
    const ready = [];
    for (const e of entries) {
      if (!isCandidate(e) || known[e.name]) continue;
      if (names.has(e.name + ".part") || names.has(e.name + ".crdownload") || names.has(e.name + ".download")) continue;
      let st;
      try { st = await S.io.stat(E.joinPath(S.io.expand(folder), e.name)); } catch { continue; }
      if (!st.isFile) continue;
      const p = pend[e.name];
      if (p && p.size === st.size && p.mtimeMs === st.mtimeMs && Date.now() - st.mtimeMs > 1200) {
        ready.push(entryOf(e.name, st));
        delete pend[e.name];
      } else pend[e.name] = { size: st.size, mtimeMs: st.mtimeMs };
    }
    for (const k in pend) if (!names.has(k)) delete pend[k];
    if (ready.length) await handleNew(folder, ready);
    else if (changed) save();
  }

  /* Files Sorta couldn't open: counted and shown, never silently treated as "doesn't fit". */
  const readIssues = { count: 0, last: "", files: [] };
  function noteReadIssue(name, e) {
    readIssues.count++;
    readIssues.last = (e && e.message) || String(e);
    if (readIssues.files.length < 20) readIssues.files.push(name);
  }
  function factsFor(folder, f) {
    const io = S.io;
    return E.makeFacts(io.expand(folder), f, {
      head: (p) => io.readHead(p),
      archive: (p) => io.listArchive(p),
      source: io.whereFrom ? (p) => io.whereFrom(p) : null,
      xlsx: io.xlsxHeader ? (p) => io.xlsxHeader(p) : null,
      dupe: (p) => originalOf(p),
      onError: noteReadIssue,
    });
  }

  /* ——— Exact copies ———
     Two files are the same when they have the same size and the same SHA-256 of their bytes. Only
     files of the same size are ever read, and each hash is remembered by path, size and date. */
  const HASH_MAX = 256 * 1048576; // read whole in the window; bigger files are never called copies
  const hashLane = IO.semaphore(2);
  const hashes = new Map();
  function hashOf(abs, st) {
    const k = abs + "|" + st.size + "|" + Math.round(st.mtimeMs);
    let p = hashes.get(k);
    if (!p) {
      p = hashLane(async () => {
        if (!st.size || st.size > HASH_MAX || !S.io.readBytes) return "";
        const bytes = await S.io.readBytes(abs);
        if (!(window.crypto && crypto.subtle)) return sha256js(bytes);
        return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (x) => x.toString(16).padStart(2, "0")).join("");
      }).catch(() => "");
      hashes.set(k, p);
      if (hashes.size > 20000) hashes.delete(hashes.keys().next().value);
    }
    return p;
  }
  /* SHA-256 in plain JS, for windows without crypto.subtle (only secure pages have it). */
  const SHA_K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  function sha256js(data) {
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const len = data.length, total = Math.ceil((len + 9) / 64) * 64;
    const W = new Uint32Array(64), block = new Uint8Array(64), dv = new DataView(block.buffer);
    for (let off = 0; off < total; off += 64) {
      if (off + 64 <= len) block.set(data.subarray(off, off + 64));
      else for (let i = 0; i < 64; i++) { const p = off + i; block[i] = p < len ? data[p] : p === len ? 0x80 : 0; }
      if (off + 64 === total) { dv.setUint32(56, Math.floor(len / 0x20000000)); dv.setUint32(60, (len * 8) >>> 0); }
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(i * 4);
      for (let i = 16; i < 64; i++) {
        const x = W[i - 15], y = W[i - 2];
        W[i] = (W[i - 16] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + W[i - 7] + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))) | 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], k = H[7];
      for (let i = 0; i < 64; i++) {
        const t1 = (k + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + SHA_K[i] + W[i]) | 0;
        const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        k = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += k;
    }
    return Array.from(H, (x) => x.toString(16).padStart(8, "0")).join("");
  }
  /* report.pdf before report (1).pdf before report (2).pdf, so when copies are moved together the
     file with the plain name is the one that's kept. */
  function copyOrder(a, b) {
    const key = (n) => { const m = /^(.*) \((\d+)\)(\.[^.]*)?$/.exec(n); return m ? [m[1] + (m[3] || ""), Number(m[2])] : [n, 0]; };
    const [x, i] = key(a), [y, j] = key(b);
    return x === y ? i - j : x < y ? -1 : 1;
  }
  /* Name, size and arrival time of each file at the top of a folder, looked up once a minute. */
  const sizeIdx = new Map();
  function folderSizes(dirAbs) {
    const c = sizeIdx.get(dirAbs);
    if (c && Date.now() - c.t < 60000) return c.p;
    const p = (async () => {
      const out = [], gate = IO.semaphore(8);
      const entries = (await S.io.list(dirAbs)).filter((e) => e.isFile && !e.name.startsWith(".") && !E.isPartialName(e.name));
      await Promise.all(entries.map((e) => gate(async () => {
        const st = await S.io.stat(E.joinPath(dirAbs, e.name)).catch(() => null);
        if (st && st.isFile) out.push({ name: e.name, size: st.size, mtimeMs: st.mtimeMs, born: st.birthtimeMs || st.mtimeMs });
      })));
      return out;
    })();
    sizeIdx.set(dirAbs, { t: Date.now(), p });
    p.catch(() => sizeIdx.delete(dirAbs));
    return p;
  }
  function noteInFolder(dirAbs, x) { const c = sizeIdx.get(dirAbs); if (c) c.p = c.p.then((a) => a.concat(x), () => [x]); }
  async function sameBytes(dirAbs, cands, abs, st) {
    const mine = await hashOf(abs, st);
    if (!mine) return "";
    for (const x of cands) {
      const p = E.joinPath(dirAbs, x.name);
      const xs = await S.io.stat(p).catch(() => null);
      if (xs && xs.isFile && xs.size === st.size && (await hashOf(p, xs)) === mine) return x.name;
    }
    return "";
  }
  /* The earlier file in the same folder with exactly the same bytes, or "". Earlier: it arrived
     first; for files that arrived together, the shorter name (report.pdf before report (1).pdf). */
  async function originalOf(path) {
    const dir = path.slice(0, path.lastIndexOf("/")), name = path.slice(dir.length + 1);
    const st = await S.io.stat(path).catch(() => null);
    if (!st || !st.isFile || !st.size || st.size > HASH_MAX) return "";
    const born = st.birthtimeMs || st.mtimeMs;
    const earlier = (x) => x.born < born - 2000 || (Math.abs(x.born - born) <= 2000 && (x.name.length < name.length || (x.name.length === name.length && x.name < name)));
    const cands = (await folderSizes(dir)).filter((x) => x.size === st.size && x.name !== name && earlier(x)).sort((a, b) => a.born - b.born);
    return cands.length ? sameBytes(dir, cands, path, st) : "";
  }
  /* A file in dirAbs with exactly the bytes of src, or "". */
  async function twinIn(dirAbs, src, size) {
    if (!size || size > HASH_MAX) return "";
    const cands = (await folderSizes(dirAbs)).filter((x) => x.size === size && E.joinPath(dirAbs, x.name) !== src);
    if (!cands.length) return "";
    const st = await S.io.stat(src);
    return sameBytes(dirAbs, cands, src, st);
  }
  /* Quick pass on names alone: the rule's top-level extension / kind / name checks.
     Files that fail it are never opened or even looked up. */
  function nameGate(rule) {
    const leaves = rule.when.filter((n) => !n.items && ["ext", "kind", "name"].includes(n.type));
    if (!leaves.length) return null;
    const pseudo = { when: leaves };
    const none = { head: async () => "", archive: async () => [] };
    return (name) => E.evaluate(pseudo, E.makeFacts("/", { name, size: 0, mtimeMs: 0 }, none));
  }
  const entryOf = (name, st) => ({ name, size: st.size, mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs });
  async function route(rules, F, ai) {
    const tried = [];
    for (const r of rules) {
      const ev = await E.evaluate(r, F, ai);
      if (ev.result === true || ev.result === null) return { rule: r, result: ev.result, trace: ev.trace, tried, category: ev.category, title: ev.title, matched: ev.matched };
      tried.push({ rule: r, ev });
    }
    return { rule: null, result: false, tried };
  }
  /* "Fails: …" for the first top-level condition that failed. */
  function failText(ev) {
    const keys = [...ev.trace.keys()];
    const root = keys[keys.length - 1];
    for (const n of (root && root.items) || []) {
      if (ev.trace.get(n) !== false) continue;
      if (n.label) return "Fails: " + n.label;
      if (n.items) return n.type === "any" ? "Fails: none of the options match" : "Fails: part of the group doesn't match";
      return "Fails: " + E.describeLeaf(n).text;
    }
    return "Doesn't fit";
  }
  function logArrival(x) {
    S.arrivals.unshift({ t: Date.now(), ...x });
    if (S.arrivals.length > 300) S.arrivals.length = 300;
  }
  async function handleNew(folder, files) {
    const rules = S.rules.filter((r) => r.on && r.folder === folder);
    const done = [];
    const batch = E.newId("b");
    let waited = 0, delay = 0;
    const waitedKeys = [];
    for (const f of files) {
      S.known[folder][f.name] = 1;
      const F = factsFor(folder, f);
      const key = fileKey(folder, f);
      const out = await route(rules, F, S.ai[key]);
      const base = { folder, name: f.name, size: f.size };
      if (out.result === true) {
        const r = await perform(out.rule, F, { delay, batch, batchLabel: "New files", category: out.category, title: out.title });
        if (r.ok) { done.push(r.act); delay += 160; logArrival({ ...base, result: "sorted", rule: out.rule.name, to: r.act.to }); }
        else logArrival({ ...base, result: r.skipped ? "skipped" : "error", rule: out.rule.name, why: r.error });
      } else if (out.result === null) {
        logArrival({ ...base, result: "waiting", rule: out.rule.name });
        if (!S.waiting.some((w) => w.key === key)) { S.waiting.unshift({ key, folder, name: f.name, size: f.size, mtimeMs: f.mtimeMs, birthtimeMs: f.birthtimeMs, ruleId: out.rule.id, t: Date.now() }); waited++; waitedKeys.push(key); }
      } else {
        logArrival({ ...base, result: "none", reasons: out.tried.map((t) => ({ rule: t.rule.name, why: failText(t.ev) })) });
      }
    }
    save();
    renderCounts(); renderFolders();
    if (S.view === "activity") renderActivity();
    if (S.view === "waiting") renderWaiting();
    if (done.length) {
      notify(done.length === 1 ? `${done[0].newName} → ${folderName(done[0].folder)}/${relTo(done[0])}` : `Sorted ${done.length} files in ${folderName(folder)}`);
      if (S.view !== "rules") toast(done.length === 1 ? `Sorted ${done[0].newName}` : `Sorted ${done.length} files`);
    }
    if (waited && queueAuto(waitedKeys)) toast(`${AI()} will check ${plural(waited, "new file")} in a few seconds`, { action: "Waiting", onAction: () => setView("waiting") });
    else if (waited) { notify(`${waited} file${waited > 1 ? "s are" : " is"} waiting for ${AI()} in ${folderName(folder)}`); toast(`${waited} file${waited > 1 ? "s" : ""} waiting for ${AI()}`, { action: "Review", onAction: () => setView("waiting") }); }
    updateTray();
  }

  /* ——— Claude checks new files by itself (Settings → Claude) ———
     Files that arrive while Sorta watches and need Claude are gathered for a few seconds and checked
     together. Files that were already in the folder still wait for the button. A daily limit keeps a
     burst of downloads from using up the plan; past it, files wait as before. */
  const AUTO_GATHER = 12000;
  const auto = { timer: 0, keys: new Set(), pausedUntil: 0, capNoted: "" };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
  function autoLeft() {
    if (S.settings.autoDay !== today()) { S.settings.autoDay = today(); S.settings.autoCount = 0; }
    return Math.max(0, (Number(S.settings.autoCap) || 100) - (S.settings.autoCount || 0));
  }
  function queueAuto(keys) {
    if (!S.settings.autoAsk || !S.sample || !keys.length) return false;
    if (!autoLeft() || auto.pausedUntil > Date.now()) return false;
    for (const k of keys) auto.keys.add(k);
    clearTimeout(auto.timer);
    auto.timer = setTimeout(runAuto, AUTO_GATHER);
    return true;
  }
  async function runAuto() {
    auto.timer = 0;
    if (!S.settings.autoAsk || !auto.keys.size) return;
    if (S.ask) { auto.timer = setTimeout(runAuto, 5000); return; } // after the check that's running
    const items = S.waiting.filter((w) => auto.keys.has(w.key));
    auto.keys.clear();
    const left = autoLeft();
    if (!items.length || !left) return;
    const take = items.slice(0, left);
    S.settings.autoCount = (S.settings.autoCount || 0) + take.length;
    save();
    await askClaude(take, null, { auto: true });
    if (!autoLeft() && auto.capNoted !== today()) {
      auto.capNoted = today();
      toast(`${AI()} has checked ${S.settings.autoCap} new files today, the daily limit in Settings. New files wait for Ask ${AI()} until tomorrow.`, { ms: 9000, action: "Settings", onAction: () => setView("settings") });
    }
  }
  /* Rules set to "new and existing files" also sort what's already in the folder.
     Runs when such a rule is turned on or saved, and when the app starts.
     Order still decides: a file goes to the first rule it fits, and if that rule
     only sorts new files, the file stays. Files you put back with Undo stay too. */
  const sweepQueue = new Set();
  function requestSweep(folder) { sweepQueue.add(folder); tick(); }
  async function sweepFolder(folder) {
    if (!S.rules.some((r) => r.on && r.folder === folder && r.scope === "all")) return;
    const rules = S.rules.filter((r) => r.on && r.folder === folder);
    let entries;
    try { entries = await S.io.list(folder); } catch { return; }
    const known = S.known[folder] || {}, skip = S.skip[folder] || {};
    const todo = entries.filter((e) => isCandidate(e) && known[e.name] && !skip[e.name]).sort((a, b) => copyOrder(a.name, b.name));
    // names first: a file no rule could take by its name is never opened
    const gates = rules.map(nameGate);
    const anyGateless = gates.some((g) => !g);
    let moved = 0, waited = 0, delay = 0;
    const batch = E.newId("b");
    for (const e of todo) {
      if (!anyGateless) {
        let pass = false;
        for (const g of gates) if ((await g(e.name)).result !== false) { pass = true; break; }
        if (!pass) continue;
      }
      let st;
      try { st = await S.io.stat(E.joinPath(S.io.expand(folder), e.name)); } catch { continue; }
      if (!st.isFile) continue;
      const f = entryOf(e.name, st);
      const F = factsFor(folder, f), key = fileKey(folder, f);
      const out = await route(rules, F, S.ai[key]);
      if (out.rule && out.rule.scope !== "all") continue; // its first rule only sorts new files
      if (out.result === true) {
        const r = await perform(out.rule, F, { delay, quiet: moved >= 12, batch, batchLabel: "Files that were already there", category: out.category, title: out.title });
        if (r.ok) { moved++; delay += 120; }
      } else if (out.result === null && !S.waiting.some((w) => w.key === key)) {
        S.waiting.unshift({ key, folder, name: f.name, size: f.size, mtimeMs: f.mtimeMs, ruleId: out.rule.id, t: Date.now() });
        waited++;
      }
    }
    if (!moved && !waited) return;
    save(); renderCounts(); renderFolders(); updateTray();
    if (moved > 12) setTimeout(() => { if (S.view === "rules") renderRack(); }, delay + 1200);
    if (S.view === "activity") renderActivity();
    if (S.view === "waiting") renderWaiting();
    const parts = [];
    if (moved) parts.push(`sorted ${moved} file${moved > 1 ? "s" : ""} already in ${folderName(folder)}`);
    if (waited) parts.push(`${waited} wait${waited > 1 ? "" : "s"} for ${AI()}`);
    const msg = parts.join(", ");
    toast(msg[0].toUpperCase() + msg.slice(1), waited ? { action: "Review", onAction: () => setView("waiting") } : { action: "Activity", onAction: () => setView("activity") });
    notify(msg[0].toUpperCase() + msg.slice(1));
  }

  function relTo(act) { const base = S.io.expand(act.folder) + "/"; return act.to.startsWith(base) ? act.to.slice(base.length).replace(/\/[^/]*$/, "") : act.to; }

  /* Carries out a rule's action on one file: move, copy or Trash, inside the rule's folder only. */
  async function perform(rule, F, opts = {}) {
    const io = S.io, a = rule.action;
    const base = { id: E.newId("a"), t: Date.now(), name: F.name, folder: rule.folder, ruleId: rule.id, rule: rule.name, size: F.size, batch: opts.batch || "", batchLabel: opts.batchLabel || "" };
    const finish = (act) => {
      if (opts.note) act.note = act.note ? act.note + " · " + opts.note : opts.note;
      if (a.classify && opts.category && E.catNorm(opts.category) !== E.catNorm(a.classify.other)) memAdd(memKey(rule), opts.category, "", "used");
      rule.sorted = (rule.sorted || 0) + 1;
      S.activity.unshift(act);
      if (S.activity.length > 500) S.activity.length = 500;
      if (!opts.quiet) flyToSlot(rule, F, opts.delay || 0);
      return { ok: true, act };
    };
    const skip = (why) => {
      S.activity.unshift({ ...base, op: "skip", error: why });
      return { ok: false, skipped: true, error: why };
    };
    try {
      const folderAbs = io.expand(rule.folder);
      const src = E.joinPath(folderAbs, F.name);
      if (!(await io.exists(src))) throw new Error("The file isn't there any more.");
      if (a.op === "trash") {
        await io.trash(src);
        return finish({ ...base, op: "trash", newName: F.name, from: src, to: "" });
      }
      if (a.classify && !opts.category) return skip(`${AI()} hasn't picked a subfolder for it yet.`);
      if (E.needsTitle(rule) && opts.title == null) return skip(`${AI()} hasn't named it yet.`);
      const extra = await E.tokenExtras(rule, F, { category: opts.category, title: opts.title });
      const p = E.plan(rule, F, extra);
      const folderReal = await io.realpath(folderAbs);
      const destDir = E.joinPath(folderAbs, p.dir);
      if (!(await io.exists(destDir))) {
        if (a.mkdir === false) return skip(`${p.dir} doesn't exist, and this rule doesn't create folders.`);
        await io.mkdirp(destDir);
      }
      const destReal = await io.realpath(destDir);
      if (!E.isInside(destReal, folderReal)) throw new Error(`Refused: ${p.dir} leads outside ${rule.folder}.`);
      if (S.settings.trashCopies && a.op === "move") {
        const twin = await twinIn(destReal, src, F.size).catch(() => "");
        if (twin) {
          await io.trash(src);
          return finish({ ...base, op: "trash", newName: F.name, from: src, to: "", note: `Exact copy of ${p.dir ? p.dir + "/" : ""}${twin}, which was already there` });
        }
      }
      let name = p.fileName, replaced = false;
      if (await io.exists(E.joinPath(destReal, name))) {
        if (a.onConflict === "skip") return skip(`${name} is already in ${p.dir}, so the new one stays where it is.`);
        if (a.onConflict === "replace") { await io.trash(E.joinPath(destReal, name)); replaced = true; }
        else {
          const b = E.baseOf(p.fileName), x = E.extOf(p.fileName);
          let i = 2;
          while (await io.exists(E.joinPath(destReal, name))) {
            name = `${b} (${i++})${x ? "." + x : ""}`;
            if (i > 999) throw new Error("Too many files with that name already.");
          }
        }
      }
      const dest = E.joinPath(destReal, name);
      if (a.op === "copy") await io.copy(src, dest); else await io.rename(src, dest);
      noteInFolder(destReal, { name, size: F.size, mtimeMs: F.mtimeMs, born: Date.now() });
      const act = { ...base, op: a.op, newName: name, from: src, to: dest, replaced };
      if (a.unzip && E.isArchiveName(name) && io.unpack) {
        const stem = E.baseOf(name).replace(/\.tar$/i, "");
        let dir = E.joinPath(destReal, stem), i = 2;
        while (await io.exists(dir)) dir = E.joinPath(destReal, `${stem} (${i++})`);
        try {
          await io.unpack(dest, dir);
          act.unpacked = dir;
          if (a.trashArchive) { await io.trash(dest); act.archiveTrashed = true; }
        } catch (e) { act.note = "Couldn't unpack it: " + e.message; }
      }
      return finish(act);
    } catch (e) {
      S.activity.unshift({ ...base, op: "error", error: e.message });
      return { ok: false, error: e.message };
    }
  }

  async function undo(act, o = {}) {
    const io = S.io;
    try {
      const keep = () => {
        S.known[act.folder] = S.known[act.folder] || {}; S.known[act.folder][act.name] = 1;
        S.skip[act.folder] = S.skip[act.folder] || {}; S.skip[act.folder][act.name] = 1; // put back by hand: no rule touches it again
      };
      if (act.op === "trash") {
        keep();
        if (!(await io.untrash(act.name, act.from))) throw new Error(`${act.name} isn't in the Trash under that name any more, or a file with its name is back in its place.`);
      } else {
        if (act.unpacked && (await io.exists(act.unpacked))) await io.trash(act.unpacked);
        if (act.archiveTrashed) await io.untrash(act.newName, act.to);
        if (act.op === "move") {
          if (!(await io.exists(act.to))) throw new Error("It was moved or deleted since.");
          if (await io.exists(act.from)) throw new Error("Another file with that name is already back in its place.");
          keep();
          await io.rename(act.to, act.from);
        } else if (await io.exists(act.to)) await io.trash(act.to);
        if (act.replaced) await io.untrash(act.newName, act.to).catch(() => false);
      }
      act.undone = true;
      const r = S.rules.find((x) => x.id === act.ruleId);
      if (r && r.sorted > 0) r.sorted--;
      if (!o.quiet) {
        save(); renderActivity(); renderRack();
        toast(act.op === "copy" ? `Removed the copy of ${act.newName}` : `Put ${act.name} back`);
      }
      return true;
    } catch (e) {
      if (!o.quiet) toast("Couldn't undo: " + e.message, { err: true });
      return false;
    }
  }

  async function undoBatch(batch, btn) {
    const acts = S.activity.filter((a) => a.batch === batch && !a.undone && ["move", "copy", "trash"].includes(a.op));
    btn && btn.classList.add("busy");
    let ok = 0;
    for (const a of acts) if (await undo(a, { quiet: true })) ok++;
    btn && btn.classList.remove("busy");
    save(); renderActivity(); renderRack(); renderCounts();
    toast(ok === acts.length ? `Put back ${ok} file${ok === 1 ? "" : "s"}` : `Put back ${ok} of ${acts.length}. The rest were moved or deleted since.`, ok === acts.length ? {} : { err: true });
  }

  function togglePause() {
    S.paused = !S.paused;
    save(); renderPause(); renderFolders(); updateTray();
    if (!S.paused) tick();
  }

  // ------------------------------------------------------------------ Claude
  const COMPILE_GUIDE = `You turn a person's description of a file-sorting rule into JSON for Sorta, a Mac app. Sorta watches the top level of one folder and moves (or copies) new files into a subfolder of that same folder.

Reply with only a JSON object:
{"rule": RULE, "notes": "one or two short sentences on anything you assumed, or empty", "unsure": "one short question if the request is ambiguous, else empty"}

RULE = {
 "name": "2-4 word name",
 "summary": "one line for the list of rules, at most 60 characters, plain English, no full stop: what it catches → where it goes, e.g. \"Passports, IDs and other personal documents → documents\"",
 "folder": "watched folder like ~/Downloads (the folder the person names; if none, use DEFAULT_FOLDER)",
 "scope": "new" (only files that arrive from now on; the default) or "all" (also sort files already in the folder; use it only when the person asks for existing / old / all files),
 "when": [conditions, ALL must be true],
 "action": {
   "op": "move", "copy" or "trash" (move to the Trash; then "to" and "rename" are ignored),
   "to": "subfolder relative to the watched folder, e.g. feeds or feeds/{year}",
   "rename": "new name WITHOUT extension using tokens, or empty to keep the name",
   "mkdir": true (create the destination folder if missing; false only if the person says not to create folders),
   "onConflict": "keep" (add a number, default) | "replace" (the older file goes to the Trash; good for feeds downloaded again and again) | "skip",
   "unzip": false (true: unpack archives into a folder next to them after moving), "trashArchive": false (true: then trash the archive),
   "fields": [{"name": "shop", "from": "name" or "text", "pattern": "regex whose first ( ) group is the value"}]  values read from the file name or its first 256 KB, usable as {shop} in "to" and "rename",
   "classify": null, or {"categories": [{"name": "invoices", "hint": "what goes here, if not obvious"}], "other": "other", "grow": false}  Claude reads each matching file and puts it in the ONE subfolder that fits; "to" contains {category} where that subfolder goes, e.g. "docs/{category}". "other" takes files that fit none; "grow": true lets Claude name a new subfolder when none fits; an empty list means Claude names them all itself. Sorta remembers the subfolders it has made for each destination (listed after this guide, if any) and gives them to every rule sorting into the same place, so a rule for "docs/{category}" already knows the subfolders of docs. Files wait for the person to press Ask, like "ai" conditions.
 }
}

Conditions. Each may also have "not": true and a short human "label" (use labels for items inside "any" groups, naming the format):
- {"type":"ext","values":["xml","csv"]}  name ends in one of these extensions
- {"type":"kind","values":["image"]}  one of: image, video, audio, document, spreadsheet, presentation, archive, installer, code, font, design
- {"type":"name","op":"contains|starts|ends|glob|regex","value":"Screenshot"}  case-insensitive, on the full file name
- {"type":"size","op":"gt|lt","mb":50}
- {"type":"age","op":"gt|lt","days":14}  time since the file landed in the folder (use with scope "all", since a new file is never old)
- {"type":"source","values":["merchants.google.com"]}  the address the file was downloaded from, or its page, contains one of these (mail.google.com for Gmail attachments)
- {"type":"text","op":"contains|regex","values":["<yml_catalog"]}  the first 256 KB of the file contains any of these (case-insensitive)
- {"type":"xml","root":["yml_catalog"],"ns":["http://base.google.com/ns/1.0"]}  XML whose root element's local name is one of root AND which declares one of ns. Give root, ns, or both.
- {"type":"columns","columns":["id","title","price"],"min":3}  the first line of a CSV/TSV has at least min of these column names (case-insensitive; a "g:" prefix is ignored)
- {"type":"archive","ext":["aep","aepx"],"name":""}  a .zip/.7z/.rar/.tar archive with an entry that has one of these extensions (and/or whose path contains name)
- {"type":"ai","question":"Is this an invoice or a receipt?"}  Claude reads the file (start of text, archive listing, or image / first PDF page) and answers yes or no. Files then WAIT until the person presses a button, so use it ONLY when no exact check can tell.
- {"type":"dupe"}  the folder already has an earlier file with exactly the same contents (byte for byte), like "report (1).pdf" next to "report.pdf"; pair it with op "trash" to clean up copies
- {"type":"any","label":"Known feed format","items":[conditions]}  at least one item is true
- {"type":"all","items":[conditions]}  every item is true (useful inside "any")

Content checks (text, xml, columns) also see inside .gz files and inside a .zip that holds one text file, and "columns" reads the first row of .xlsx files. So when compressed or Excel versions should match too, include gz, zip or xlsx in the ext check.
"Either this or that" requests become one "any" group, e.g. "a .psd, or a zip with a .psd inside": {"type":"any","items":[{"type":"ext","values":["psd"]},{"type":"archive","ext":["psd"]}]}.
Tokens also include {source}: the site the file was downloaded from.

How to write good rules:
- Prefer exact checks. When the person names a known format, write the real signatures you know: root elements, XML namespaces, header columns, magic strings. Put alternatives in an "any" group, one labelled item per format. Make each format check specific enough that unrelated files of the same extension (a sitemap.xml, a bank statement .csv) do NOT match.
- Put a cheap ext or kind check first when the person mentions extensions.
- The destination must be a subfolder of the watched folder: "feeds", "./feeds", "feeds/{year}". Never an absolute path, "~", or "..". If the person names an outside folder, use a subfolder with that name and say so in notes.
- Tokens for "to" and "rename": {name} (original name without extension), {ext}, {date} (YYYY-MM-DD, file's modified date), {year}, {month}, {day}, {title} (a clear name Claude gives the file after reading it, like "2025-03 Invoice Acme Corp"; use it in "rename" when the person wants files named by what they are; the file then waits for Claude like an "ai" check).
- Use "move" unless the person says copy.
- When the person wants Claude to sort, categorize or split files into several subfolders (e.g. "resumes, receipts, invoices, personal documents and so on"), put the files Claude should look at in "when" (cheap exact checks such as ext) and use action.classify. Use their words and language for the subfolder names: short, lowercase, no slashes. If they end the list with "etc." or "and so on", add the few obvious categories that fit the files you see in the folder (about 12 at most) and say so in notes. If they let Claude decide ("as you see fit"), give an empty list. Add a hint wherever a name could be read two ways. Don't add an "ai" condition as well unless they also want some files left alone. When the person wants files sorted "like before" or into a destination Sorta already has subfolders for, use that same destination (e.g. "docs/{category}") and leave categories empty or list only new ones.
- The person may write in any language; the rule's name and notes are in English.

Signatures you can rely on (add your own knowledge):
- Google Merchant / Meta (Facebook) XML feed: RSS 2.0 or Atom declaring namespace http://base.google.com/ns/1.0
- Yandex Market YML: root yml_catalog
- Google Merchant / Meta CSV or TSV: columns id, title, description, availability, condition, price, link, image_link, brand, gtin, mpn (use min 5 or 6)
- TikTok catalog: columns sku_id, title, description, availability, condition, price, link, image_link, brand
- Avito autoload XML: root Ads (with formatVersion attribute); Ozon / Wildberries exports are usually xlsx, so say so in notes if asked

Example. "PDFs in Downloads: have Claude sort them into docs/ by type: resumes, invoices, receipts, personal documents, other" ->
{"rule":{"name":"Documents by type","folder":"~/Downloads","when":[{"type":"ext","values":["pdf"]}],"action":{"op":"move","to":"docs/{category}","rename":"","classify":{"categories":[{"name":"resumes","hint":"CVs and résumés"},{"name":"invoices","hint":"bills asking for payment"},{"name":"receipts","hint":"proof of a payment already made"},{"name":"personal documents","hint":"passports, IDs, certificates and other papers about a person"}],"other":"other","grow":false}}},"notes":"","unsure":""}

Example. "If a .zip has an .aep or .aepx inside, move it to ./ae_templates" ->
{"rule":{"name":"AE templates","folder":"~/Downloads","when":[{"type":"archive","ext":["aep","aepx"],"label":"After Effects project inside"}],"action":{"op":"move","to":"ae_templates","rename":""}},"notes":"","unsure":""}`;

  function claudeError(e) {
    const code = e && e.code;
    if (code === "not_granted") return `${AI()} isn't allowed for Sorta. Allow it from the app's Permissions menu and try again.`;
    if (code === "rate_limited") return `${AI()} is busy or you've reached a usage limit. Try again in a minute.`;
    if (code === "invalid_json") return `${AI()}'s answer couldn't be read as a rule. Try saying it a little differently.`;
    if (code === "cancelled") return "";
    return (e && e.message) || `${AI()} couldn't answer.`;
  }

  async function folderNames(folder, max = 80) {
    try {
      const entries = (await S.io.list(folder)).filter(isCandidate);
      const withTime = await Promise.all(entries.slice(0, 300).map(async (e) => {
        try { return { name: e.name, t: (await S.io.stat(E.joinPath(S.io.expand(folder), e.name))).mtimeMs }; } catch { return { name: e.name, t: 0 }; }
      }));
      return withTime.sort((a, b) => b.t - a.t).slice(0, max).map((x) => x.name);
    } catch { return []; }
  }

  async function draftRule(text, folder, base) {
    const names = await folderNames(folder);
    const input = COMPILE_GUIDE.replace("DEFAULT_FOLDER", folder) +
      `\n\nFolders the person already watches: ${watchedFolders().join(", ")}` +
      `\nFiles at the top of ${folder} right now (newest first): ${names.length ? names.join(" | ") : "(none)"}` +
      memoryForDraft() +
      (base ? `\n\nThe current rule is:\n${JSON.stringify(stripRule(base))}\nChange it as the person asks below and return the whole new rule.` : "") +
      `\n\nThe person wrote:\n"""\n${text}\n"""`;
    const out = await S.sample.json(input, claudeOpts("draft"));
    const raw = (out && out.rule) || out || {};
    const res = E.normalizeRule({ ...raw, id: base ? base.id : undefined, on: base ? base.on : false, sorted: base ? base.sorted : 0, folder: raw.folder || folder, source: "claude", prompt: base ? base.prompt : text }, { folder });
    // Claude's draft comes with a summary; one the person wrote stays
    delete res.rule.summaryManual;
    if (base && base.summaryManual && base.summary) { res.rule.summary = base.summary; res.rule.summaryManual = true; }
    else if (res.rule.summary) res.rule.summaryKey = sumKey(res.rule);
    return { ...res, notes: String(out?.notes || "").slice(0, 600), unsure: String(out?.unsure || "").slice(0, 300) };
  }
  function memoryForDraft() {
    const keys = Object.keys(S.subfolders).filter((k) => memShown(k).length);
    if (!keys.length) return "";
    return "\n\nSubfolders Sorta has already made, by destination. A rule whose \"to\" puts {category} in the same place (e.g. docs/{category}) gets these automatically, so don't repeat them in classify.categories; list only new ones the person names:\n" +
      keys.map((k) => `- in ${memLabel(k)}: ${memShown(k).map((x) => x.name + (x.hint ? ` (${x.hint})` : "")).join("; ")}`).join("\n");
  }
  function stripRule(r) { return { name: r.name, folder: r.folder, scope: r.scope, when: r.when, action: r.action }; }

  async function digest(F, chars = 1500) {
    const lines = [`name: ${F.name}`, `size: ${fmtSize(F.size)}`, `modified: ${new Date(F.mtimeMs || Date.now()).toISOString().slice(0, 10)}`];
    const src = await F.source();
    if (src.length) lines.push(`downloaded from: ${src.slice(0, 2).map((u) => u.slice(0, 160)).join(" | ")}`);
    if (/^(xlsx|xlsm)$/.test(F.ext)) {
      const c = await F.columns();
      lines.push(c.length ? `Excel first-row columns: ${c.slice(0, 40).join(", ")}` : "Excel workbook");
    } else if (E.isArchiveName(F.name)) {
      const a = await F.archive();
      lines.push(`archive with ${a.length} entries: ${a.slice(0, 40).join(" | ")}${a.length > 40 ? " | …" : ""}`);
      const head = await F.head();
      if (E.looksText(head)) lines.push("its single text file starts with:\n" + head.slice(0, chars));
    } else if (!["image", "video", "audio", "installer", "font"].includes(F.kind) && F.ext !== "pdf" && F.size > 0) {
      const head = await F.head();
      if (E.looksText(head)) {
        const x = await F.xml();
        if (x.root) lines.push(`XML root <${x.root}>${x.ns.length ? "; namespaces: " + x.ns.slice(0, 8).join(", ") : ""}`);
        const c = await F.columns();
        if (c.length > 1) lines.push(`first-line columns: ${c.slice(0, 40).join(", ")}`);
        lines.push("starts with:\n" + head.slice(0, chars));
      } else lines.push("binary content");
    }
    return lines.join("\n");
  }

  async function imageFor(F) {
    if (!S.images || S.mode !== "app") return null;
    try {
      let b64 = "", type = "image/png";
      const direct = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
      if (direct[F.ext] && F.size < 1048576) { b64 = await S.io.readBase64(F.path); type = direct[F.ext]; }
      else if ((direct[F.ext] || ["pdf", "heic", "heif", "tif", "tiff"].includes(F.ext)) && F.size < 60 * 1048576) b64 = await S.io.previewPng(F.path);
      if (!b64) return null;
      const bin = atob(b64); const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return new Blob([u8], { type });
    } catch { return null; }
  }

  /* ——— Asking Claude about waiting files ———
     One request at a time: files with a picture (an image, or a PDF's first page) go a few to a
     request, other files up to six. Each file is sorted as soon as its answer arrives.
     Claude doesn't report how many tokens a call used, so the counts shown are Sorta's estimates. */
  const IMG_TOKENS = 1600; // each picture is downsized to about 1.2 megapixels before it's sent
  const PER_REQUEST = 6;
  const picsPerRequest = () => Math.max(1, Math.min(4, S.maxImages || 4));
  const tokOf = (s) => Math.ceil(String(s || "").length / 3); // rough, for Latin and Cyrillic text alike
  const STOP_CODES = ["not_granted", "sampling_disabled", "rate_limited", "session_expired", "not_declared", "capability_disabled", "capability_removed",
    // the Mac app's providers: no key yet, a refused key, Claude Code missing or signed out
    "no_provider", "auth", "no_claude_code", "not_logged_in"];
  function willHavePicture(w) {
    if (!S.images || S.mode !== "app") return false;
    const x = E.extOf(w.name).toLowerCase();
    if (["png", "jpg", "jpeg", "gif", "webp"].includes(x)) return w.size < 5 * 1048576;
    return ["pdf", "heic", "heif", "tif", "tiff"].includes(x) && w.size < 60 * 1048576;
  }
  function fileTokens(w, pic) {
    const meta = 45 + tokOf(w.name);
    if (pic) return meta + IMG_TOKENS;
    if (E.isArchiveName(w.name)) return meta + 320;
    if (["image", "video", "audio", "installer", "font"].includes(E.kindOf(w.name)) || E.extOf(w.name).toLowerCase() === "pdf" || !w.size) return meta;
    return meta + 80 + Math.ceil(Math.min(w.size, 1500) / 2.7);
  }
  function readProfile() {
    const o = claudeOpts("read");
    const tier = o.modelTier === "inherit" ? "default" : o.modelTier;
    const think = o.effort ? { low: 300, medium: 900, high: 2500 }[o.effort] : { quick: 200, default: 900, complex: 1500 }[tier] || 900;
    const m = MODELS.find((x) => x.id === S.settings.claudeRead) || MODELS[2];
    return { think, secs: { quick: 4, default: 12, complex: 22 }[tier] || 12, model: m.tier === "inherit" ? `the one your ${AI()} chat uses` : m.label.split(" · ")[0] };
  }
  const catListText = (list) => list.map((x) => `- ${x.name}${x.hint ? ": " + x.hint : ""}`).join("\n");
  function planAsk(items) {
    const jobs = items.map((w) => {
      const own = S.rules.find((r) => r.id === w.ruleId);
      const mine = S.rules.filter((r) => r.on && r.folder === w.folder);
      const upTo = own && mine.includes(own) ? mine.slice(0, mine.indexOf(own) + 1) : mine;
      return { w, qs: uniq(upTo.flatMap(E.aiQuestions)), cats: own && own.action.classify ? [own] : [], titles: own && E.needsTitle(own) ? [own] : [], pic: willHavePicture(w) };
    });
    const batches = [], pics = jobs.filter((j) => j.pic), PICS = picsPerRequest();
    for (let i = 0; i < pics.length; i += PICS) batches.push(pics.slice(i, i + PICS));
    const rest = jobs.filter((j) => !j.pic);
    for (let i = 0; i < rest.length; i += PER_REQUEST) batches.push(rest.slice(i, i + PER_REQUEST));
    const P = readProfile();
    let requests = 0, inTok = 0, outTok = 0;
    for (const b of batches) {
      const qs = uniq(b.flatMap((j) => j.qs)), cats = uniq(b.flatMap((j) => j.cats)), names = b.filter((j) => j.titles.length).length;
      if (!qs.length && !cats.length && !names) continue;
      requests++;
      inTok += 170 + qs.reduce((n, q) => n + tokOf(q) + 4, 0) + cats.reduce((n, r) => n + 90 + tokOf(catListText(subfoldersFor(r))), 0) + (names ? 90 : 0) + b.reduce((n, j) => n + fileTokens(j.w, j.pic), 0);
      outTok += P.think + 25 + b.length * (qs.length + cats.length) * 30 + names * 30;
    }
    return { jobs, batches, requests, inTok, outTok, pics: jobs.length - rest.length, texts: rest.length, secs: requests * P.secs, model: P.model };
  }
  const fmtTok = (n) => n < 1000 ? String(Math.round(n)) : n < 1e6 ? (n / 1000).toFixed(n < 1e4 ? 1 : 0) + "K" : (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + "M";
  function fmtDur(s) {
    if (s < 60) return "under a minute";
    const m = Math.round(s / 60);
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
  }
  const fmtClock = (s) => { s = Math.floor(s); const hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, "0"); return hh ? `${hh}:${String(mm).padStart(2, "0")}:${ss}` : `${mm}:${ss}`; };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;

  /* The "Ask Claude about all" button: estimate first when it's more than a few requests. */
  function onAskAll() {
    if (S.ask) { S.ask.stopped = true; if (S.ask.ctl) S.ask.ctl.abort(); renderAskHead(); return; }
    if (S.askPlan) { S.askPlan = null; renderAskHead(); return; }
    const plan = planAsk(S.waiting.slice());
    if (plan.requests < 4) { askClaude(S.waiting.slice()); return; }
    S.askPlan = plan;
    renderAskHead();
  }
  function renderAskHead() {
    const ask = $("#askAllBtn"), panel = $("#askPanel"), run = S.ask;
    $("#view-waiting").classList.toggle("asking", !!run);
    ask.hidden = (!S.waiting.length && !run) || (!!S.askPlan && !run); // the estimate has its own Start and Cancel
    ask.disabled = !S.sample;
    ask.classList.toggle("primary", !run && !S.askPlan);
    ask.textContent = run ? (run.stopped ? "Stopping…" : "Stop") : S.askPlan ? "Cancel" : S.waiting.length > 1 ? `Ask ${AI()} about all ${S.waiting.length}` : `Ask ${AI()}`;
    $("#view-waiting .sheet-head p").hidden = !S.waiting.length || !!run || !!S.askPlan;
    if (run && run.plan.requests > 1) { panel.hidden = false; paintProgress(panel, run); return; }
    if (S.askPlan && !run) { panel.hidden = false; panel.replaceChildren(...planView(S.askPlan)); return; }
    panel.hidden = true; panel.replaceChildren();
  }
  function planView(p) {
    const stat = (big, small) => h("div", { class: "ap-stat" }, h("b", null, big), h("small", null, small));
    const how = [];
    if (p.pics) how.push(`${plural(p.pics, "PDF or picture", "PDFs and pictures")} go up to ${picsPerRequest()} per request, each with a picture of its page (about ${IMG_TOKENS.toLocaleString("en-US")} tokens each)`);
    if (p.texts) how.push(`${plural(p.texts, p.pics ? "other file" : "file")} go up to ${PER_REQUEST} per request, with the start of their text or their archive list`);
    const start = h("button", { class: "btn primary", type: "button", onclick: () => { S.askPlan = null; askClaude(S.waiting.slice()); } }, `Start checking ${plural(p.jobs.length, "file")}`);
    const cancel = h("button", { class: "btn ghost", type: "button", onclick: () => { S.askPlan = null; renderAskHead(); } }, "Cancel");
    return [
      h("div", { class: "ap-stats" },
        stat(String(p.requests), p.requests === 1 ? `request to ${AI()}` : `requests to ${AI()}`),
        stat("~" + fmtTok(p.inTok), `tokens ${AI()} reads`),
        stat("~" + fmtTok(p.outTok), `tokens ${AI()} thinks and writes`),
        stat("~" + fmtDur(p.secs).replace("under a minute", "<1 min"), "one request at a time")),
      h("p", null, how.join("; ") + `. Model: ${p.model}.`),
      h("p", { class: "ap-note" }, `${usageNote()} ${AI()} doesn't tell Sorta the real token counts, so these are estimates; the time is corrected once the first answers arrive. Files are sorted as their answers come in, and you can stop at any point.`),
      h("div", { class: "ap-acts" }, start, cancel)];
  }
  function paintProgress(panel, run) {
    if (!run.ui || !panel.contains(run.ui.bar)) {
      run.ui = { bar: h("i"), a: h("div", { class: "ap-line" }), b: h("div", { class: "ap-line sub" }) };
      panel.replaceChildren(h("div", { class: "ap-bar" }, run.ui.bar), run.ui.a, run.ui.b);
    }
    const p = run.plan;
    run.ui.bar.style.width = `${Math.min(100, (run.checked / Math.max(1, run.total)) * 100)}%`;
    run.ui.a.replaceChildren(h("b", null, `${run.checked} of ${run.total} checked`),
      ` · ${run.sorted} sorted · ${run.stayed} stay` + (run.moveErr ? ` · ${run.moveErr} couldn't be moved` : "") + (run.failed ? ` · ${run.failed} couldn't be checked` : "") + (run.unsure ? ` · ${run.unsure} still waiting` : ""));
    const leftReq = Math.max(0, p.requests - run.req);
    const avg = run.reqMs.length ? run.reqMs.reduce((a, b) => a + b, 0) / run.reqMs.length / 1000 : p.secs / Math.max(1, p.requests);
    run.ui.b.textContent = (run.stopped ? "Stopping… " : `Request ${Math.min(run.req + 1, p.requests)} of ${p.requests} · `) +
      `~${fmtTok(run.inTok + run.outTok)} tokens so far · ${fmtClock((Date.now() - run.t0) / 1000)}` + (leftReq && !run.stopped ? (avg * leftReq < 60 ? " · less than a minute left" : ` · about ${fmtDur(avg * leftReq)} left`) : "");
  }
  // takes a sorted file's row out of the list without redrawing the rest
  function dropWaitingRow(key) {
    for (const li of $("#waitingList").children) if (li.dataset.key === key) { li.classList.add("leaving"); setTimeout(() => li.remove(), 300); }
  }

  /* ——— Subfolder memory ———
     Sorta remembers every subfolder a "Claude picks the subfolder" rule has used or made, with what
     goes in it, by the destination's name. So docs/{category} in any watched folder knows the
     subfolders of docs, including ones another rule made. A rule's own list comes first. */
  const memKey = (rule) => { const to = rule.action.to || "", i = to.indexOf("{category}"); return (i < 0 ? to : to.slice(0, i)).replace(/\/+$/, "").toLowerCase(); };
  const memLabel = (key) => (key ? key + "/" : "the watched folder");
  /* how: "used" (a file went there), "rule" (named in a rule), "claude" (Claude made it), "disk" (found on disk) */
  function memAdd(key, name, hint, how) {
    name = E.cleanValue(name).slice(0, 40);
    if (!name || name === "unknown") return false;
    const m = (S.subfolders[key] = S.subfolders[key] || []);
    let e = m.find((x) => E.catNorm(x.name) === E.catNorm(name));
    const isNew = !e;
    if (!e) { if (m.length >= 80) return false; e = { name, hint: "", n: 0, t: Date.now() }; if (how === "disk") e.disk = 1; m.push(e); }
    if (hint && (!e.hint || (e.auto && how !== "disk"))) { e.hint = String(hint).trim().slice(0, 160); e.auto = how === "disk" ? 1 : 0; }
    if (how === "used") { e.n = (e.n || 0) + 1; e.t = Date.now(); }
    if (how !== "disk") delete e.hidden; // forgotten, then used or named again: it's back
    return isNew;
  }
  // forgetting hides it, so a folder that's still on disk isn't added back by the next look
  function memForget(key, name) {
    const e = (S.subfolders[key] || []).find((x) => x.name === name);
    if (e) e.hidden = 1;
    save();
  }
  const memShown = (key) => (S.subfolders[key] || []).filter((x) => !x.hidden);
  /* Folders already inside a rule's destination (docs/ for docs/{category}) join the memory, made by
     hand or not. Claude gets a few of the file names in each as a hint of what goes there. */
  async function memScanRule(rule) {
    const c = rule.action.classify;
    if (!c || !S.io) return 0;
    const to = rule.action.to || "", i = to.indexOf("{category}");
    const prefix = i < 0 ? "" : to.slice(0, i).replace(/\/+$/, "");
    if (!prefix || /[{}]/.test(prefix)) return 0; // the watched folder itself holds other rules' folders
    const dir = E.joinPath(S.io.expand(rule.folder), prefix), key = memKey(rule);
    let entries;
    try { entries = await S.io.list(dir); } catch { return 0; }
    let added = 0;
    for (const e of entries) {
      if (!e.isDirectory || e.name.startsWith(".") || E.catNorm(e.name) === E.catNorm(c.other)) continue;
      const known = (S.subfolders[key] || []).find((x) => E.catNorm(x.name) === E.catNorm(e.name));
      let hint = "";
      if (!known || !known.hint) {
        const inside = await S.io.list(E.joinPath(dir, e.name)).catch(() => []);
        const names = inside.filter((x) => x.isFile && !x.name.startsWith(".")).slice(0, 3).map((x) => x.name);
        if (names.length) hint = ("holds files like " + names.join(", ")).slice(0, 160);
      }
      if (memAdd(key, e.name, hint, "disk")) added++;
    }
    return added;
  }
  async function memScanAll() {
    let n = 0;
    for (const r of S.rules) if (r.action.classify) n += await memScanRule(r).catch(() => 0);
    return n;
  }
  // a rule's own subfolders join the memory too
  function memSeed(rule) {
    const c = rule.action.classify;
    if (c) for (const x of c.categories) memAdd(memKey(rule), x.name, x.hint, "rule");
  }
  /* The rule's own subfolders, then the ones Sorta remembers for its destination (most used first). */
  function subfoldersFor(rule) {
    const c = rule.action.classify;
    if (!c) return [];
    const out = c.categories.map((x) => ({ name: x.name, hint: x.hint || "" }));
    const mem = memShown(memKey(rule)).sort((x, y) => (y.n || 0) - (x.n || 0));
    for (const x of mem) {
      if (E.catNorm(x.name) === E.catNorm(c.other)) continue;
      const own = out.find((y) => E.catNorm(y.name) === E.catNorm(x.name));
      if (own) { if (!own.hint && x.hint) own.hint = x.hint; }
      else if (out.length < 40) out.push({ name: x.name, hint: x.hint || "" });
    }
    return out;
  }
  function pickSubfolder(rule, answer) {
    const c = rule.action.classify, want = E.cleanValue(answer);
    const hit = subfoldersFor(rule).find((x) => E.catNorm(x.name) === E.catNorm(want));
    if (hit) return { name: hit.name, isNew: false };
    if (c.grow && want && want !== "unknown" && E.catNorm(want) !== E.catNorm(c.other)) return { name: want.slice(0, 40), isNew: true };
    return { name: c.other, isNew: false };
  }

  /* What Claude needs to answer for this file: the yes/no questions and the subfolder picks of the
     rules that wait on it, in order, up to the rule that will take the file anyway. */
  async function claudeNeeds(w, F) {
    const qs = [], cats = [], titles = [], ai = S.ai[w.key] || {};
    for (const r of S.rules.filter((x) => x.on && x.folder === w.folder)) {
      const ev = await E.evaluate(r, F, S.ai[w.key]);
      if (ev.result === true) break;
      if (ev.result !== null) continue;
      if (ev.matched === null) qs.push(...E.aiQuestions(r).filter((q) => !(E.aiKey(q) in ai)));
      if (r.action.classify && !(E.catKey(r) in ai)) cats.push(r);
      if (E.needsTitle(r) && !(E.titleKey(r) in ai)) titles.push(r);
      if (ev.matched === true) break; // only the subfolder or the name is missing: this rule takes it
    }
    return { qs: uniq(qs), cats, titles };
  }
  function askPrompt(qs, qFiles, tasks, parts, named) {
    const out = ["You help a file-sorting app decide about files, using only what is shown about each file."];
    const fileList = (f) => (f.length === 1 ? "file " + f[0] : "files " + f.join(", "));
    if (qs.length) out.push(`Answer each question with true or false for the files listed with it. If you can't tell, answer false.\n\nQuestions:\n${qs.map((q, i) => `Q${i + 1} (${fileList(qFiles[i])}). ${q}`).join("\n")}`);
    for (const [i, t] of tasks.entries()) {
      const c = t.rule.action.classify, known = subfoldersFor(t.rule);
      const head = `Task T${i + 1}: put ${t.files.length === 1 ? "file " + t.files[0] : "each of files " + t.files.join(", ")} into the ONE subfolder that fits it best.`;
      const list = known.length ? `Subfolders:\n${catListText(known)}` : "";
      const none = known.length
        ? (c.grow ? `Reuse a listed subfolder whenever the file fits its description, even if you'd have named it differently, and write its name exactly as listed. Only if none fits, name a new subfolder: 1 to 3 words, lowercase, in the same language and style as the list, general enough for similar files, and add "about": one short line saying what belongs in it. Answer "${c.other}" only for a one-off file.` : `If none fits, answer "${c.other}". Use the names exactly as written.`)
        : `Name the subfolder yourself: 1 to 3 words, lowercase, describing what kind of document or file it is, general enough that similar files land together, and add "about": one short line saying what belongs in it. Use the same name for files of the same kind. Answer "${c.other}" if you can't tell.`;
      out.push([head, list, none].filter(Boolean).join("\n"));
    }
    if (named && named.length) out.push(`Names: give ${fileList(named)} a clear file name: what the file is, who it's from or about, and its date if one is shown, most telling words first, like "2025-03 Invoice Acme Corp" or "Passport scan Anna Ivanova". Write it in the language of the file's own text, at most 60 characters, without the extension. If you can't tell what it is, answer its current name.`);
    out.push(parts.join("\n\n"));
    const shape = [qs.length ? `"answers":[{"file":1,"q":1,"yes":true,"why":"a few words"}]` : "", tasks.length ? `"categories":[{"file":1,"task":1,"category":"subfolder name","why":"a few words"${tasks.some((t) => t.rule.action.classify.grow) ? ',"about":"only for a new subfolder"' : ""}}]` : "", named && named.length ? `"names":[{"file":1,"name":"the new name"}]` : ""].filter(Boolean).join(",");
    out.push(`Reply with only JSON: {${shape}}${qs.length ? " with one answer per question and listed file" : ""}${tasks.length ? `${qs.length ? "," : ""} one category per file in each task` : ""}${named && named.length ? `${qs.length || tasks.length ? "," : ""} one name per file to name` : ""}.`);
    return out.join("\n\n");
  }

  /* Asks Claude the rules' questions about waiting files, sorting each batch as its answer arrives. */
  async function askClaude(items, btn, o = {}) {
    if (!S.sample) { toast(`${AI()} isn't available here.`, { err: true }); return; }
    if (S.ask) return;
    await memScanAll().catch(() => 0);
    const plan = planAsk(items);
    const P = readProfile();
    const run = S.ask = { plan, total: items.length, checked: 0, sorted: 0, stayed: 0, failed: 0, unsure: 0, moveErr: 0, req: 0, inTok: 0, outTok: 0, t0: Date.now(), reqMs: [], ctl: null, stopped: false, error: "", lastErr: "", auto: !!o.auto };
    if (btn) btn.classList.add("busy");
    renderAskHead();
    const tick = setInterval(() => { if (S.ask === run && run.plan.requests > 1) paintProgress($("#askPanel"), run); }, 1000);
    const batchId = E.newId("b");
    let last = "";
    try {
      for (const planned of plan.batches) {
        if (run.stopped) break;
        const batch = planned.filter((j) => S.waiting.some((x) => x.key === j.w.key)); // skips files you pressed Leave on
        if (!batch.length) continue;
        for (const j of batch) { j.F = factsFor(j.w.folder, j.w); Object.assign(j, await claudeNeeds(j.w, j.F)); }
        const allQs = uniq(batch.flatMap((j) => j.qs));
        const tasks = [];
        batch.forEach((j, i) => { for (const r of j.cats) { let t = tasks.find((x) => x.rule === r); if (!t) tasks.push((t = { rule: r, files: [] })); t.files.push(i + 1); } });
        const whys = {};
        const named = batch.map((j, i) => (j.titles.length ? i + 1 : 0)).filter(Boolean);
        if (allQs.length || tasks.length || named.length) {
          const t = Date.now();
          // pictures go in the order of the files they show; the text says which is which
          const imgs = [], picNo = {};
          for (let i = 0; i < batch.length; i++) {
            if (!batch[i].pic || imgs.length >= picsPerRequest()) continue;
            const b = await imageFor(batch[i].F);
            if (b) { imgs.push(b); picNo[i] = imgs.length; }
          }
          if (run.stopped) break;
          const parts = [];
          for (let i = 0; i < batch.length; i++) parts.push(`FILE ${i + 1}${picNo[i] ? ` (its picture is attached: picture ${picNo[i]} of ${imgs.length})` : ""}\n${await digest(batch[i].F)}`);
          const qFiles = allQs.map((q) => batch.map((j, i) => (j.qs.includes(q) ? i + 1 : 0)).filter(Boolean));
          const prompt = askPrompt(allQs, qFiles, tasks, parts, named);
          run.ctl = new AbortController();
          let out;
          try { out = await S.sample.json(prompt, { ...claudeOpts("read"), signal: run.ctl.signal, images: imgs.length ? imgs : undefined }); }
          catch (e) {
            const code = e && e.code;
            if (code === "cancelled") break;
            run.req++; run.reqMs.push(Date.now() - t);
            run.inTok += tokOf(prompt) + imgs.length * IMG_TOKENS;
            if (STOP_CODES.includes(code)) { run.error = claudeError(e); if (run.auto) auto.pausedUntil = Date.now() + 3600000; break; }
            run.failed += batch.length; run.checked += batch.length; run.lastErr = claudeError(e);
            if (S.ask === run) renderAskHead();
            continue;
          }
          run.req++; run.reqMs.push(Date.now() - t);
          run.inTok += tokOf(prompt) + imgs.length * IMG_TOKENS;
          run.outTok += tokOf(JSON.stringify(out)) + P.think;
          for (const n of (out && Array.isArray(out.names) && out.names) || []) {
            const j = batch[Number(n.file) - 1];
            if (!j || !j.titles.length || typeof n.name !== "string") continue;
            const name = E.cleanTitle(n.name, j.F.ext);
            S.ai[j.w.key] = S.ai[j.w.key] || {};
            for (const r of j.titles) S.ai[j.w.key][E.titleKey(r)] = { name };
            S.ai[j.w.key]._t = Date.now();
          }
          for (const a of (out && Array.isArray(out.answers) && out.answers) || []) {
            const j = batch[Number(a.file) - 1]; const q = allQs[Number(a.q) - 1];
            if (!j || !q) continue;
            const key = j.w.key;
            S.ai[key] = S.ai[key] || {};
            S.ai[key][E.aiKey(q)] = a.yes === true;
            S.ai[key]._t = Date.now();
            if (a.why) whys[key] = String(a.why).slice(0, 160);
          }
          for (const c of (out && Array.isArray(out.categories) && out.categories) || []) {
            const t = tasks[Number(c.task) - 1], file = Number(c.file), j = batch[file - 1];
            if (!t || !j || !t.files.includes(file) || typeof c.category !== "string" || !c.category.trim()) continue;
            const picked = pickSubfolder(t.rule, c.category);
            S.ai[j.w.key] = S.ai[j.w.key] || {};
            S.ai[j.w.key][E.catKey(t.rule)] = { name: picked.name };
            S.ai[j.w.key]._t = Date.now();
            // a subfolder Claude named itself goes into the memory with its description, so the next
            // files, in this rule and any rule sorting into the same folder name, land in it too
            if (picked.isNew) memAdd(memKey(t.rule), picked.name, typeof c.about === "string" ? c.about : "", "claude");
            whys[j.w.key] = picked.name + (c.why ? " — " + String(c.why).slice(0, 140) : "");
          }
        }
        // sort this batch right away
        let delay = 0;
        for (const j of batch) {
          run.checked++;
          const rules = S.rules.filter((r) => r.on && r.folder === j.w.folder);
          const res = await route(rules, j.F, S.ai[j.w.key]);
          if (res.result === null) { run.unsure++; continue; }
          S.waiting = S.waiting.filter((x) => x.key !== j.w.key);
          dropWaitingRow(j.w.key);
          const why = whys[j.w.key];
          if (res.result === true) {
            const r = await perform(res.rule, j.F, { delay, batch: batchId, batchLabel: `After ${AI()} checked`, note: why ? `${AI()}: ` + why : "", category: res.category, title: res.title });
            if (r.ok) { run.sorted++; delay += 140; } else { run.moveErr++; run.lastErr = r.error || run.lastErr; }
            last = r.ok ? `${j.w.name}: sorted by ${res.rule.name}${why ? `. ${AI()}: ` + why : ""}` : `${j.w.name}: ${AI()} said yes, but it couldn't be moved. ${r.error || ""}`;
          } else {
            run.stayed++;
            const rn = (S.rules.find((r) => r.id === j.w.ruleId) || {}).name || "the rule";
            logArrival({ folder: j.w.folder, name: j.w.name, size: j.w.size, result: "none", reasons: [{ rule: rn, why: `${AI()} said no` + (why ? ": " + why : "") }] });
            last = `${j.w.name} stays where it is${why ? `. ${AI()}: ` + why : ""}`;
          }
        }
        save(); renderCounts(); renderRack(); updateTray();
        if (S.ask === run) renderAskHead();
      }
    } finally {
      clearInterval(tick);
      S.ask = null;
      if (btn) btn.classList.remove("busy");
      save(); renderWaiting(); renderCounts(); renderRack(); updateTray();
      if (auto.keys.size && !auto.timer) auto.timer = setTimeout(runAuto, 3000); // new files that came in meanwhile
    }
    const done = run.sorted + run.stayed + run.moveErr;
    const tail = (run.moveErr ? `, ${run.moveErr} couldn't be moved (see Activity)` : "") + (run.failed ? `, ${run.failed} couldn't be checked (${run.lastErr})` : "") + (run.unsure ? `, ${run.unsure} still need an answer` : "");
    if (run.auto && done) notify(run.total === 1 && done === 1 ? last : `${AI()} checked ${plural(done, "new file")}: ${run.sorted} sorted, ${run.stayed} left in place`);
    if (run.error) toast(`${run.error} ${AI()} checked ${done} of ${run.total} before stopping; the rest are still waiting.${run.auto ? " Automatic checks pause for an hour." : ""}`, { err: true });
    else if (run.total === 1 && done === 1) toast(last, { ms: 7000, action: "Activity", onAction: () => { S.actTab = run.sorted ? "sorted" : "arrivals"; setView("activity"); } });
    else if (run.total === 1 && run.failed) toast(run.lastErr, { err: true });
    else toast(`${run.stopped ? "Stopped. " : ""}${AI()} checked ${plural(done, "file")}: ${run.sorted} sorted, ${run.stayed} left in place${tail}.`, { ms: 9000 });
  }

  async function suggestPrompt(folder, picked, others, dest) {
    const pickedFacts = picked.slice(0, 10).map((f) => factsFor(folder, f));
    const exts = new Set(pickedFacts.map((F) => F.ext));
    const contrast = others.filter((f) => exts.has(E.extOf(f.name))).slice(0, 8).map((f) => factsFor(folder, f));
    const otherNames = others.slice(0, 60).map((f) => f.name);
    const dig = async (arr) => (await Promise.all(arr.map((F) => digest(F, 600)))).map((d, i) => `#${i + 1}\n${d}`).join("\n\n");
    const input = `A person picked some files in ${folder} and wants a sorting rule that catches files like these and not the others. Write the request they could type into the app: one or two plain sentences in their voice that name the folder, the exact signals to look for (extension, name pattern, format signatures such as XML root or namespace or CSV columns, or what's inside an archive) and the destination subfolder. Prefer exact signals. Only suggest asking Claude to read the file when nothing exact separates them.

Destination they want: ${dest ? dest : "(not given; suggest a short lowercase subfolder name)"}

PICKED FILES
${await dig(pickedFacts)}

OTHER FILES WITH THE SAME EXTENSIONS (should not match unless clearly the same kind)
${contrast.length ? await dig(contrast) : "(none)"}

OTHER NAMES IN THE FOLDER
${otherNames.join(" | ") || "(none)"}

Reply with only JSON: {"prompt":"the request","why":"one sentence: what the picked files share that the others don't"}`;
    return S.sample.json(input, claudeOpts("draft"));
  }

  /* Canned answers for a copy of the page opened outside Claude (local testing). */
  function mockSample() {
    const fn = async () => ({ text: "" });
    fn.limits = async () => ({});
    fn.json = async (input) => {
      await sleep(900);
      const s = String(input);
      if (s.startsWith("Write a one-line summary")) {
        const rows = [...s.matchAll(/^(\d+)\. “([^”]+)”: [\s\S]*?(?:move|copy) it to ([^,.\n]+)|^(\d+)\. “([^”]+)”: [^\n]*Trash/gm)];
        return { summaries: rows.map((m) => m[1] ? { rule: Number(m[1]), text: `${m[2]} → ${m[3].replace(/\/?\{category\}.*$/, "")} (demo)` } : { rule: Number(m[4]), text: `${m[5]} → Trash (demo)` }) };
      }
      if (s.startsWith("A person picked")) return { prompt: "In Downloads, when a .zip arrives that has an .aep or .aepx file inside, move it to ./ae_templates", why: "The picked archives each contain an After Effects project; the other zip has only photos." };
      if (s.startsWith("You help a file-sorting")) {
        const qn = (s.match(/^Q\d+ \(/gm) || []).length;
        const names = [...s.matchAll(/^FILE (\d+).*\nname: (.+)$/gm)].map((m) => ({ file: Number(m[1]), name: m[2] }));
        const answers = names.flatMap(({ file, name }) => Array.from({ length: qn }, (_, i) => {
          const yes = /invoice|receipt|bill|сч[её]т|чек/i.test(name);
          return { file, q: i + 1, yes, why: yes ? "the name says it's an invoice (demo answer)" : "nothing suggests an invoice (demo answer)" };
        }));
        // subfolder tasks: pick the listed subfolder whose name shares a word with the file name
        const categories = [];
        for (const m of s.matchAll(/^Task T(\d+): put (?:each of files|file) ([\d, ]+) into[^\n]*\n([\s\S]*?)(?=\n\n)/gm)) {
          const list = [...m[3].matchAll(/^- ([^:\n]+)/gm)].map((x) => x[1].trim());
          const other = (/answer "([^"]+)"/.exec(m[3]) || [])[1] || "other";
          for (const file of m[2].split(",").map(Number)) {
            const nm = ((names.find((x) => x.file === file) || {}).name || "").toLowerCase();
            const hit = list.find((c) => c.toLowerCase().split(/\s+/).some((w) => w.length > 3 && nm.includes(w.replace(/s$/, ""))));
            // asked to name one: the first word of the file name, as a demo stand-in
            const invent = /name a new subfolder|Name the subfolder yourself/.test(m[3]) && (/[a-zа-яё]{3,}/i.exec(nm) || [])[0];
            if (hit || !invent) categories.push({ file, task: Number(m[1]), category: hit || other, why: hit ? "the name fits (demo answer)" : "nothing fits (demo answer)" });
            else categories.push({ file, task: Number(m[1]), category: invent, why: "named after the file (demo answer)", about: `files like ${nm} (demo answer)` });
          }
        }
        // names: the old name tidied up, as a demo stand-in
        const toName = ((/^Names: give (?:files? )([\d, ]+) a clear/m.exec(s) || [])[1] || "").split(",").map(Number).filter(Boolean);
        const named = toName.map((file) => {
          const nm = (names.find((x) => x.file === file) || {}).name || "";
          return { file, name: "2026-12 " + nm.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) + " (demo)" };
        });
        return { answers, categories, names: named };
      }
      const req = s.split('The person wrote:\n"""\n')[1] || s;
      const pick = /aep|after effects|\.zip/i.test(req) ? "ae" : /feed|фид/i.test(req) ? "feeds" : /screenshot|скрин/i.test(req) ? "shots" : "images";
      return { rule: clone(E.PRESETS.find((p) => p.key === pick).rule), notes: `This is a canned demo answer because ${AI()} isn't connected in this copy of the page.`, unsure: "" };
    };
    return fn;
  }

  // ------------------------------------------------------------------ dictation (Groq)
  const groqAuthPath = () => S.io.dataDir + "/groq-auth";
  // where this copy keeps its data, as people read it: ~/.sorta (artifact) or ~/Library/Application Support/Sorta (Mac app)
  const dataName = () => (S.io && S.io.dataDir ? S.io.pretty(S.io.dataDir) : "~/.sorta");
  const Mic = { state: "idle", kind: "", rec: null, chunks: [], stream: null, proc: null, exit: null, t0: 0, raf: 0, analyser: null, ctx: null, err: "", level: 0, peak: 0, poll: 0, dev: "" };

  /* Audio inputs as ffmpeg lists them, in its order (the order changes when devices come and go). */
  async function listMics() {
    if (!S.io || !S.io.tools.ffmpeg) return [];
    const r = await S.io.run(S.io.tools.ffmpeg, ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""], { timeout: 8000 }).catch(() => null);
    const txt = (r && r.stderr) || "", at = txt.indexOf("audio devices:");
    if (at < 0) return [];
    const out = [];
    for (const line of txt.slice(at).split("\n").slice(1)) {
      const m = line.match(/\]\s*\[(\d+)\]\s+(.+?)\s*$/);
      if (!m) break;
      out.push({ index: Number(m[1]), name: m[2] });
    }
    return out;
  }
  /* Loudness of 16-bit WAV audio: the whole file's peak, and the level of its last `tail` samples. */
  function wavLevel(bytes, tail) {
    let off = -1;
    for (let i = 12; i < Math.min(bytes.length - 8, 4096); i++) {
      if (bytes[i] === 0x64 && bytes[i + 1] === 0x61 && bytes[i + 2] === 0x74 && bytes[i + 3] === 0x61) { off = i + 8; break; }
    }
    if (off < 0) return null;
    const n = Math.floor((bytes.length - off) / 2);
    const dv = new DataView(bytes.buffer, bytes.byteOffset + off, n * 2);
    let peak = 0, sum = 0;
    const from = tail ? Math.max(0, n - tail) : 0;
    for (let i = 0; i < n; i++) {
      const v = Math.abs(dv.getInt16(i * 2, true)) / 32768;
      if (v > peak) peak = v;
      if (i >= from) sum += v * v;
    }
    return { peak, rms: Math.sqrt(sum / Math.max(1, n - from)), samples: n };
  }
  const SILENT = 0.002; // peak under about -54 dB: nothing but a muted or blocked input
  function silenceMessage() {
    return `Sorta heard only silence from ${Mic.dev ? `“${Mic.dev}”` : "the microphone"}, so nothing was sent to Groq. Pick your microphone in Settings → Dictation. If it's already right, macOS may be blocking it: System Settings → Privacy & Security → Microphone.`;
  }
  const VOCAB = "File sorting rules. Downloads, Desktop, Documents, subfolder, .zip, .xml, .csv, .tsv, .pdf, .aep, .aepx, feeds, Google Merchant, Meta, Facebook, TikTok, Yandex Market, YML, After Effects.";

  async function micToggle() {
    if (Mic.state === "recording") return micStop();
    if (Mic.state !== "idle") return;
    if (S.mode !== "app") { toast("Dictation works in the installed app."); return; }
    if (!S.groq.saved) { showKeyPanel(); return; }
    Mic.chunks = []; Mic.err = "";
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error("no web audio");
      // a microphone picked in Settings is recorded with ffmpeg, which can address it by name
      if (S.settings.micName && S.io.tools.ffmpeg) throw new Error("picked microphone");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      Mic.dev = stream.getAudioTracks()[0]?.label || "";
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) || "";
      Mic.stream = stream;
      Mic.rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      Mic.rec.ondataavailable = (e) => { if (e.data && e.data.size) Mic.chunks.push(e.data); };
      Mic.rec.start(250);
      Mic.kind = "web"; Mic.peak = 0; Mic.level = 0;
      try {
        Mic.ctx = new AudioContext();
        const src = Mic.ctx.createMediaStreamSource(stream);
        Mic.analyser = Mic.ctx.createAnalyser(); Mic.analyser.fftSize = 512;
        src.connect(Mic.analyser);
      } catch { Mic.analyser = null; }
    } catch (webErr) {
      if (!S.io.tools.ffmpeg) { toast("Sorta can't reach the microphone here. Install ffmpeg (brew install ffmpeg) so it can record, or use macOS dictation in the text box.", { err: true, ms: 8000 }); return; }
      const out = S.io.dataDir + "/tmp/dictation.wav";
      // Device 0 is often a virtual input (screen sharing, Teams, remote desktop) that only ever gives
      // silence, so Sorta records the picked microphone, else the one macOS uses by default.
      let input = ":default";
      Mic.dev = "";
      if (S.settings.micName) {
        const mics = await listMics();
        const hit = mics.find((m) => m.name === S.settings.micName);
        if (hit) { input = ":" + hit.index; Mic.dev = hit.name; }
        else toast(`“${S.settings.micName}” isn't connected, so Sorta records from the system's default microphone.`, { ms: 6000 });
      }
      const p = S.io.spawn(S.io.tools.ffmpeg, ["-hide_banner", "-loglevel", "error", "-f", "avfoundation", "-i", input, "-ac", "1", "-ar", "16000", "-y", out]);
      Mic.proc = p; Mic.kind = "ffmpeg"; Mic.out = out; Mic.analyser = null; Mic.peak = 0; Mic.level = 0;
      // the recording grows on disk: read it a few times a second for the level meter
      clearInterval(Mic.poll);
      Mic.poll = setInterval(async () => {
        if (Mic.state !== "recording" || Mic.kind !== "ffmpeg") return;
        const b = await S.io.readBytes(out).catch(() => null);
        const lv = b && wavLevel(b, 4800);
        if (lv) { Mic.peak = Math.max(Mic.peak, lv.peak); Mic.level = Math.min(1, lv.rms * 6); }
      }, 300);
      let errText = "";
      p.stderr.on("data", (c) => { errText += c; });
      Mic.exit = new Promise((res) => { p.on("exit", (code) => res(code)); p.on("error", (e) => { errText += e.message; res(-1); }); });
      Mic.exit.then((code) => {
        if (Mic.state === "recording" && Mic.kind === "ffmpeg") { // ended on its own: no microphone access
          Mic.state = "idle"; renderMic();
          toast("Recording stopped: " + (errText.trim().split("\n").pop() || "ffmpeg exited " + code), { err: true, ms: 8000 });
        }
      });
    }
    Mic.state = "recording"; Mic.t0 = Date.now();
    renderMic(); drawWave();
  }

  async function micStop() {
    Mic.state = "transcribing"; renderMic();
    cancelAnimationFrame(Mic.raf); clearInterval(Mic.poll);
    let path = "";
    const dur = Date.now() - Mic.t0;
    try {
      if (Mic.kind === "web") {
        await new Promise((res) => { Mic.rec.onstop = res; try { Mic.rec.stop(); } catch { res(); } });
        Mic.stream.getTracks().forEach((t) => t.stop());
        Mic.ctx?.close().catch(() => {});
        const type = Mic.rec.mimeType || "audio/webm";
        const blob = new Blob(Mic.chunks, { type });
        if (dur < 600 || blob.size < 2000) throw new Error("");
        if (Mic.analyser && Mic.peak < SILENT) throw new Error(silenceMessage());
        path = S.io.dataDir + "/tmp/dictation." + (type.includes("mp4") ? "m4a" : "webm");
        await S.io.writeBytes(path, new Uint8Array(await blob.arrayBuffer()));
      } else {
        Mic.proc.stdin.write("q").catch(() => {});
        const code = await Promise.race([Mic.exit, sleep(1500).then(() => "slow")]);
        if (code === "slow") { Mic.proc.kill("SIGINT").catch(() => {}); await Promise.race([Mic.exit, sleep(2500)]); }
        if (dur < 600) throw new Error("");
        path = Mic.out;
        const lv = wavLevel(await S.io.readBytes(path).catch(() => new Uint8Array(0)), 0);
        if (lv && lv.samples > 4000 && lv.peak < SILENT) throw new Error(silenceMessage());
      }
      const text = await groqTranscribe(path);
      if (text) await typeInto($("#prompt"), text);
      else toast("Groq didn't hear any words. Try again a little closer to the microphone.");
    } catch (e) {
      if (e.message) toast(e.message, { err: true, ms: 7000 });
    } finally {
      Mic.state = "idle"; renderMic();
      if (path) S.io.remove(path).catch(() => {});
    }
  }

  /* Checks a pasted key with Groq before keeping it. A key Groq refuses is not saved;
     if Groq can't be reached, the key is saved and the message says it wasn't checked. */
  async function saveGroqKey(k) {
    const tmp = S.io.dataDir + "/tmp/groq-auth-check";
    await S.io.writeText(tmp, "Authorization: Bearer " + k + "\n");
    await S.io.run("/bin/chmod", ["600", tmp]).catch(() => {});
    let verdict = null, why = "";
    try {
      const r = await S.io.run(S.io.tools.curl, ["-sS", "--max-time", "15", "-H", "@" + tmp, "https://api.groq.com/openai/v1/models"], { timeout: 20000 });
      try {
        const j = JSON.parse(r.stdout);
        if (j.error) { verdict = false; why = j.error.message || "the key was refused"; }
        else verdict = Array.isArray(j.data);
      } catch { why = (r.stderr || "no answer").trim().split("\n").pop(); }
    } catch (e) { why = e.message; }
    if (verdict === false) { await S.io.remove(tmp).catch(() => {}); throw new Error("Groq didn't accept this key: " + why); }
    await S.io.rename(tmp, groqAuthPath());
    S.groq = { saved: true, tail: k.slice(-4) };
    return verdict ? "Groq key works and is saved on this Mac." : "Key saved, but Sorta couldn't reach Groq to check it (" + why.slice(0, 120) + ").";
  }

  /* Paste-and-save field for the Groq key, used in Settings and under the rule box. */
  function groqKeyForm(o = {}) {
    const app = S.mode === "app";
    const id = o.inline ? "groqKeyInline" : "groqKey";
    const inp = h("input", { class: "field mono", id, type: "password", disabled: !app, autocomplete: "off", spellcheck: "false",
      placeholder: !app ? "Available in the installed app" : S.groq.saved ? "Paste a new key to replace the saved one" : "Paste your key here (gsk_…)" });
    const eye = h("button", { class: "btn ghost icon", type: "button", "aria-label": "Show or hide the key", title: "Show or hide", disabled: !app }, svg(ICON.eye));
    eye.addEventListener("click", () => { inp.type = inp.type === "password" ? "text" : "password"; inp.focus(); });
    const save = h("button", { class: "btn primary", type: "button", disabled: true }, "Save key");
    const note = h("p", { class: "composer-note", hidden: true });
    const clean = () => inp.value.trim().replace(/^authorization:\s*/i, "").replace(/^bearer\s+/i, "").replace(/\s+/g, "");
    const valid = (k) => /^[A-Za-z0-9_\-]{20,200}$/.test(k);
    const go = async () => {
      const k = clean();
      if (!valid(k)) { note.hidden = false; note.className = "composer-note err"; note.textContent = "That doesn't look like a Groq API key. Keys start with gsk_."; return; }
      save.classList.add("busy"); inp.disabled = true; note.hidden = true;
      try {
        const msg = await saveGroqKey(k);
        inp.value = "";
        toast(msg);
        o.onSaved ? o.onSaved() : renderSettings();
      } catch (e) { note.hidden = false; note.className = "composer-note err"; note.textContent = e.message; }
      finally { save.classList.remove("busy"); inp.disabled = !app; save.disabled = !clean(); }
    };
    inp.addEventListener("input", () => { save.disabled = !app || !clean(); note.hidden = true; });
    inp.addEventListener("paste", () => setTimeout(() => { if (valid(clean())) go(); }, 0)); // paste is enough
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
    save.addEventListener("click", go);
    return h("div", { class: "key-form" },
      h("label", { class: "lbl", for: id }, "Groq API key"),
      h("div", { class: "key-row" }, h("div", { class: "key-field" }, inp, eye), save),
      note,
      h("p", { class: "hint" }, "Get one at ", h("a", { href: "https://console.groq.com/keys", target: "_blank", rel: "noopener noreferrer" }, "console.groq.com/keys"),
        `. Paste it here: Sorta checks it with Groq and keeps it only on this Mac, in ${dataName()}/groq-auth.`));
  }

  function showKeyPanel() {
    let panel = $("#keyPanel");
    if (!panel) {
      const close = h("button", { class: "btn ghost icon", type: "button", "aria-label": "Close", onclick: () => panel.remove() }, svg(ICON.x));
      panel = h("div", { class: "key-panel", id: "keyPanel" },
        h("div", { class: "key-panel-head" }, h("b", null, "Add a Groq key to dictate"), close),
        groqKeyForm({ inline: true, onSaved: () => { panel.remove(); toast("Key saved. Press the microphone and speak."); if (S.view === "settings") renderSettings(); } }));
      $("#composer").append(panel);
    }
    $("#groqKeyInline")?.focus();
  }

  async function groqTranscribe(path) {
    const args = ["-sS", "--max-time", "90", "-X", "POST", "https://api.groq.com/openai/v1/audio/transcriptions",
      "-H", "@" + groqAuthPath(), "-F", "model=" + (S.settings.groqModel || "whisper-large-v3-turbo"), "-F", "file=@" + path,
      "-F", "response_format=verbose_json", "-F", "temperature=0", "--form-string", "prompt=" + VOCAB];
    if (S.settings.groqLang) args.push("-F", "language=" + S.settings.groqLang);
    const r = await S.io.run(S.io.tools.curl, args, { timeout: 100000 });
    let j;
    try { j = JSON.parse(r.stdout); } catch { throw new Error("Groq didn't answer: " + (r.stderr.trim() || "no response").slice(0, 200)); }
    if (j.error) throw new Error("Groq: " + (j.error.message || "the request failed"));
    if (Array.isArray(j.segments) && j.segments.length) {
      return j.segments.filter((x) => !(Number(x.no_speech_prob) > 0.7)).map((x) => String(x.text || "").trim()).filter(Boolean).join(" ").trim();
    }
    return String(j.text || "").trim();
  }

  function drawWave() {
    const c = $("#micWave"); const g = c.getContext("2d");
    const bars = 16; const buf = Mic.analyser ? new Float32Array(Mic.analyser.fftSize) : null;
    const loop = () => {
      if (Mic.state !== "recording") return;
      g.clearRect(0, 0, c.width, c.height);
      let level;
      if (buf) {
        Mic.analyser.getFloatTimeDomainData(buf);
        let sum = 0; for (const v of buf) { sum += v * v; if (Math.abs(v) > Mic.peak) Mic.peak = Math.abs(v); }
        level = Math.min(1, Math.sqrt(sum / buf.length) * 5);
      } else level = Mic.level;
      level = Math.max(0.06, level); // flat bars: the microphone hears nothing
      g.fillStyle = "#fff";
      for (let i = 0; i < bars; i++) {
        const k = 0.35 + 0.65 * Math.abs(Math.sin(Date.now() / 140 + i * 0.9));
        const hh = Math.max(4, level * k * c.height);
        g.globalAlpha = 0.55 + 0.45 * k;
        g.fillRect(i * 8 + 1, (c.height - hh) / 2, 4, hh);
      }
      const s = Math.floor((Date.now() - Mic.t0) / 1000);
      $("#micTime").textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
      Mic.raf = requestAnimationFrame(loop);
    };
    loop();
  }
  function renderMic() {
    const b = $("#micBtn");
    b.classList.toggle("rec", Mic.state === "recording");
    b.classList.toggle("busy", Mic.state === "transcribing");
    b.setAttribute("aria-label", Mic.state === "recording" ? "Stop and transcribe" : Mic.state === "transcribing" ? "Transcribing" : "Dictate with Groq");
    b.title = Mic.state === "recording" ? "Stop and transcribe" : Mic.state === "transcribing" ? "Transcribing with Groq…" : S.mode === "app" ? "Dictate (Groq Whisper)" : "Dictation works in the installed app";
    if (Mic.state !== "recording") $("#micTime").textContent = "0:00";
  }

  async function typeInto(ta, text) {
    const start = ta.selectionStart ?? ta.value.length, end = ta.selectionEnd ?? ta.value.length;
    const before = ta.value.slice(0, start), after = ta.value.slice(end);
    const sep = before && !/\s$/.test(before) ? " " : "";
    const insert = sep + text;
    ta.focus();
    if (reduceMotion) { ta.value = before + insert + after; }
    else {
      const step = Math.max(1, Math.ceil(insert.length / 40));
      for (let i = 0; i <= insert.length; i += step) { ta.value = before + insert.slice(0, i) + after; autosize(ta); await sleep(14); }
      ta.value = before + insert + after;
    }
    const pos = (before + insert).length; ta.setSelectionRange(pos, pos);
    autosize(ta);
  }
  function autosize(ta) { ta.style.height = "auto"; ta.style.height = Math.min(220, Math.max(64, ta.scrollHeight)) + "px"; }

  // ------------------------------------------------------------------ toasts, status, flights
  function toast(msg, o = {}) {
    if (!msg) return;
    const el = h("div", { class: "toast" + (o.err ? " err" : ""), role: o.err ? "alert" : "status" }, h("span", null, msg));
    if (o.action) el.append(h("button", { class: "btn small", type: "button", onclick: () => { o.onAction?.(); close(); } }, o.action));
    $("#toasts").append(el);
    const t = setTimeout(close, o.ms || 4200);
    function close() { clearTimeout(t); el.classList.add("out"); setTimeout(() => el.remove(), 260); }
  }
  function setStatus(s) { const el = $("#status"); if (el.textContent !== s) el.textContent = s; }

  function flyToSlot(rule, F, delay = 0) {
    const slot = $(`.rule[data-id="${CSS.escape(rule.id)}"] .slot`);
    const from = $(`.folder[data-folder="${CSS.escape(rule.folder)}"]`);
    const land = () => { if (slot) { const n = slot.querySelector(".num"); if (n) n.textContent = rule.sorted; slot.classList.remove("bump"); void slot.offsetWidth; slot.classList.add("bump"); } };
    if (reduceMotion || !slot || !from || S.view !== "rules" || document.hidden) { land(); return; }
    setTimeout(() => {
      const a = from.getBoundingClientRect(), b = slot.getBoundingClientRect();
      if (!b.width || b.bottom < 0 || b.top > innerHeight) { land(); return; }
      from.classList.add("receiving");
      const el = h("div", { class: "flier" }, extBadge(F.name), h("span", null, F.name));
      $("#flights").append(el);
      const x0 = a.left + 20, y0 = a.top + a.height / 2 - 14, x1 = b.left + 8, y1 = b.top + 10;
      const cx = (x0 + x1) / 2, cy = Math.min(y0, y1) - 140;
      const frames = [];
      for (let i = 0; i <= 16; i++) {
        const t = i / 16, u = 1 - t;
        const x = u * u * x0 + 2 * u * t * cx + t * t * x1, y = u * u * y0 + 2 * u * t * cy + t * t * y1;
        frames.push({ transform: `translate(${x}px, ${y}px) scale(${1 - 0.3 * t})`, opacity: t > 0.88 ? Math.max(0, (1 - t) * 8) : 1, offset: t });
      }
      el.animate(frames, { duration: 950, easing: "cubic-bezier(.5,0,.3,1)" }).finished.then(() => { el.remove(); from.classList.remove("receiving"); land(); }, () => { el.remove(); land(); });
    }, delay);
  }

  // ------------------------------------------------------------------ views
  const VIEW_TITLES = { rules: "Rules", get waiting() { return `Waiting for ${AI()}`; }, activity: "Activity", report: "Folder report", settings: "Settings" };
  function setView(v) {
    S.view = v;
    for (const b of $$("#views .view-btn")) b.classList.toggle("is-on", b.dataset.view === v);
    for (const k of Object.keys(VIEW_TITLES)) {
      const el = $("#view-" + k);
      el.hidden = k !== v;
      if (k === v) { el.classList.remove("enter"); void el.offsetWidth; el.classList.add("enter"); }
    }
    $("#viewTitle").textContent = VIEW_TITLES[v];
    if (v === "waiting") renderWaiting();
    if (v === "activity") renderActivity();
    if (v === "settings") renderSettings();
    if (v === "report") renderReport();
    if (v === "rules") renderRack();
    renderSub();
    $("#benchScroll").scrollTop = 0;
  }
  function renderSub() {
    const on = S.rules.filter((r) => r.on).length;
    const sub = { rules: S.rules.length ? `${on} of ${S.rules.length} on` : "", waiting: S.waiting.length ? `${S.waiting.length} file${S.waiting.length > 1 ? "s" : ""}` : "", activity: "", settings: "" }[S.view];
    $("#viewSub").textContent = sub || "";
  }

  function renderAll(first) {
    renderFolders(first); renderComposerFolders(); renderPresets(); renderRack(first); renderCounts(); renderPause(); renderMic(); renderSub();
  }
  function renderCounts() {
    $("#cRules").textContent = S.rules.length || "";
    $("#cWaiting").textContent = S.waiting.length || "";
    const today = S.activity.filter((a) => a.op !== "error" && !a.undone && Date.now() - a.t < 864e5).length;
    $("#cActivity").textContent = today || "";
    renderSub();
  }
  function renderPause() {
    const b = $("#pauseBtn");
    b.replaceChildren(svg(S.paused ? ICON.play : ICON.pause), S.paused ? "Resume watching" : "Pause watching");
    if (S.paused) setStatus("Paused");
  }

  function renderFolders(first) {
    const ul = $("#folderList");
    ul.replaceChildren(...watchedFolders().map((f, i) => {
      const rules = S.rules.filter((r) => r.folder === f);
      const on = rules.some((r) => r.on);
      const err = S.folderErr[f];
      const li = h("li", {
        class: "folder " + (err ? "err" : S.paused && on ? "paused" : on ? "watching" : ""),
        "data-folder": f, style: `--i:${i}` + (first ? "" : ";animation:none"),
        title: err ? "Can't open this folder: " + err : on ? `Watching ${f}` : `${f}: no rules are on`,
      },
      h("span", { class: "pulse" }),
      h("span", null, h("b", null, folderName(f)), h("small", null, err ? "Can't open" : f)),
      h("span", { class: "n" }, rules.length ? rules.length + (rules.length === 1 ? " rule" : " rules") : ""));
      li.addEventListener("click", () => { $("#composerFolder").value = f; setView("rules"); $("#prompt").focus(); });
      return li;
    }));
  }

  function standardFolders() { return ["~/Downloads", "~/Desktop", "~/Documents", "~/Pictures"]; }
  function folderOptions(selected) {
    return uniq([...watchedFolders(), ...standardFolders(), selected].filter(Boolean)).map((f) => h("option", { value: f, selected: f === selected }, folderName(f) + "  ·  " + f));
  }
  function renderComposerFolders() {
    const sel = $("#composerFolder");
    const cur = sel.value || watchedFolders()[0] || "~/Downloads";
    sel.replaceChildren(...folderOptions(cur));
    sel.value = cur;
  }

  function renderPresets() {
    const box = $("#presets");
    box.replaceChildren(h("span", { class: "eyebrow" }, "Start from"), ...E.PRESETS.map((p) =>
      h("button", { class: "preset" + (p.ai ? " ai" : p.smart ? " smart" : ""), type: "button", onclick: () => {
        const raw = clone(p.rule);
        if (p.key !== "shots") raw.folder = $("#composerFolder").value || raw.folder;
        openEditor(E.normalizeRule(raw).rule, { isNew: true });
      } }, h("i"), p.title)));
  }

  function costClass(n) {
    const c = E.nodeCost(n);
    return c >= 3 ? "ai" : c >= 1 ? "look" : "";
  }
  /* Sentence for a rule's conditions, built from chips. */
  function sentenceEl(rule, o = {}) {
    const p = h("p", { class: "sentence" });
    let i = 0;
    p.append("When a file ");
    if (!rule.when.length) p.append(h("span", { class: "chip" }, "… add a condition"));
    rule.when.forEach((n, idx) => { if (idx) p.append(" and "); add(n, 0); });
    if (o.withAction) {
      p.append(", " + (rule.action.op === "copy" ? "copy" : "move") + " it to ");
      p.append(h("span", { class: "chip mono" }, folderName(rule.folder) + "/" + (rule.action.to || "…")));
      if (rule.action.rename) { p.append(" named "); p.append(h("span", { class: "chip mono" }, rule.action.rename + (rule.action.rename.includes("{ext}") ? "" : ".{ext}"))); }
    }
    p.append(".");
    return p;
    function add(n, depth) {
      if (n.items) {
        p.append(n.type === "any" ? (n.not ? "is none of " : "is one of ") : (n.not ? "isn't all of " : ""));
        n.items.forEach((it, j) => { if (j) p.append(n.type === "any" ? " or " : " and "); add(it, depth + 1); });
        return;
      }
      const d = E.describeLeaf(n);
      const c = h("span", { class: "chip " + costClass(n) + (o.pop ? " pop" : ""), style: `--i:${i++}`, title: n.label ? n.label + ": " + (d.detail || d.text) : d.detail || d.text });
      // a label names an option inside a group; on its own the plain description reads better
      if (n.label && depth > 0) { c.append(n.label); if (o.detail) c.append(h("span", { class: "d" }, " · " + d.text)); }
      else c.append(d.text);
      p.append(c);
    }
  }

  /* A card shows the rule's one-line summary; its full conditions open underneath. Without a
     summary yet, the conditions themselves show, cut to one line. */
  const OPEN = new Set();
  const leafCount = (nodes) => nodes.reduce((n, x) => n + (x.items ? leafCount(x.items) : 1), 0);
  function cardBody(rule) {
    const open = OPEN.has(rule.id), full = sentenceEl(rule);
    const sum = rule.summary ? h("p", { class: "rule-sum", title: rule.summaryManual ? "" : `Summary written by ${AI()}` }, rule.summary) : null;
    if (!sum) full.classList.add("clamp");
    const n = leafCount(rule.when);
    const more = h("button", { class: "rule-more", type: "button", "aria-expanded": String(open), "aria-label": (open ? "Hide the checks of " : "Show the checks of ") + rule.name }, svg(ICON.down), h("span"));
    const label = () => { more.lastChild.textContent = OPEN.has(rule.id) ? "Hide checks" : `${plural(n, "check")}`; };
    label();
    const box = h("div", { class: "rule-full" }, full);
    more.addEventListener("click", (e) => {
      e.stopPropagation();
      const art = more.closest(".rule");
      if (OPEN.has(rule.id)) OPEN.delete(rule.id); else OPEN.add(rule.id);
      const now = OPEN.has(rule.id);
      art.classList.toggle("open", now); more.setAttribute("aria-expanded", String(now));
      more.setAttribute("aria-label", (now ? "Hide the checks of " : "Show the checks of ") + rule.name);
      label();
    });
    // the toggle sits at the end of the title row, so every closed card is the same height
    return { more, sum, box };
  }
  function ruleCard(rule, idx, first) {
    const content = E.usesContent(rule), body = cardBody(rule);
    const sw = h("button", { class: "switch", type: "button", role: "switch", "aria-checked": String(rule.on), "aria-label": (rule.on ? "Turn off " : "Turn on ") + rule.name });
    sw.addEventListener("click", (e) => { e.stopPropagation(); setRuleOn(rule, !rule.on); });
    const main = h("div", { class: "rule-main", role: "button", tabIndex: 0, "aria-label": "Edit " + rule.name },
      // the name has the first line to itself; the folder and badges sit on a quiet line under the summary
      h("div", { class: "rule-head" }, h("h3", { title: rule.name }, rule.name), body.more),
      body.sum || body.box,
      h("div", { class: "rule-meta" },
        h("span", { class: "where", title: "Watches " + rule.folder }, rule.folder),
        content >= 3 ? h("span", { class: "flag ai", title: `${AI()} decides for each file` }, `Asks ${AI()}`) : content >= 1 ? h("span", { class: "flag look", title: "Looks inside the files" }, "Reads contents") : null,
        rule.scope === "all" ? h("span", { class: "flag all", title: "Also sorts files that were already in the folder" }, "Existing files too") : null),
      body.sum ? body.box : null);
    main.addEventListener("click", (e) => { if (!e.target.closest(".rule-more")) openEditor(rule); });
    main.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openEditor(rule); } });
    const slot = h("div", { class: "slot", title: `${rule.action.op === "copy" ? "Copies" : "Moves"} files to ${rule.folder}/${rule.action.to}` },
      h("span", { class: "num" }, String(rule.sorted || 0)),
      h("span", { class: "op" }, rule.action.op === "copy" ? "copy to" : "move to"),
      h("span", { class: "to" }, rule.action.to + "/"));
    // order only matters among rules of the same folder, so the arrows step past other folders' rules
    const mates = S.rules.filter((r) => r.folder === rule.folder), k = mates.indexOf(rule), fn = folderName(rule.folder);
    const grip = h("span", { class: "grip", title: "Drag to change the order", "aria-hidden": "true" }, svg(ICON.grip));
    const tools = h("div", { class: "rule-tools" },
      h("button", { class: "btn ghost icon", type: "button", title: k === 0 ? `First of the ${fn} rules` : `Check before “${mates[k - 1].name}”`, "aria-label": `Move ${rule.name} up among the ${fn} rules`, disabled: k === 0, onclick: () => moveRule(rule, -1) }, svg(ICON.up)),
      grip,
      h("button", { class: "btn ghost icon", type: "button", title: k === mates.length - 1 ? `Last of the ${fn} rules` : `Check after “${mates[k + 1].name}”`, "aria-label": `Move ${rule.name} down among the ${fn} rules`, disabled: k === mates.length - 1, onclick: () => moveRule(rule, 1) }, svg(ICON.down)));
    const art = h("article", { class: "rule" + (rule.on ? "" : " off") + (first ? "" : " no-anim") + (OPEN.has(rule.id) ? " open" : "") + (rule.summary ? " has-sum" : ""), "data-id": rule.id, style: `--i:${idx}` }, sw, main, slot, tools);
    // drag by the grip (the card itself stays clickable)
    grip.addEventListener("pointerdown", () => { art.draggable = true; });
    art.addEventListener("dragstart", (e) => {
      if (!art.draggable) { e.preventDefault(); return; }
      Drag.id = rule.id; art.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", rule.name);
    });
    art.addEventListener("dragend", () => { art.draggable = false; Drag.id = ""; art.classList.remove("dragging"); clearDrop(); });
    art.addEventListener("dragover", (e) => {
      if (!Drag.id || Drag.id === rule.id) return;
      e.preventDefault(); e.dataTransfer.dropEffect = "move";
      const r = art.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
      if (Drag.over !== art || Drag.after !== after) { clearDrop(); Drag.over = art; Drag.after = after; art.classList.add(after ? "drop-after" : "drop-before"); }
    });
    art.addEventListener("dragleave", (e) => { if (!art.contains(e.relatedTarget)) { art.classList.remove("drop-before", "drop-after"); if (Drag.over === art) Drag.over = null; } });
    art.addEventListener("drop", (e) => {
      e.preventDefault();
      const moving = S.rules.find((r) => r.id === Drag.id), after = Drag.after;
      clearDrop();
      if (!moving || moving === rule) return;
      const tops = rackTops();
      S.rules.splice(S.rules.indexOf(moving), 1);
      S.rules.splice(S.rules.indexOf(rule) + (after ? 1 : 0), 0, moving);
      save(); renderRack(); flipRack(tops);
      if (moving.folder !== rule.folder) toast(`Order only matters among rules of the same folder; ${moving.name} watches ${folderName(moving.folder)}.`);
    });
    return art;
  }
  const Drag = { id: "", over: null, after: false };
  function clearDrop() { for (const el of $$("#rack .drop-before, #rack .drop-after")) el.classList.remove("drop-before", "drop-after"); Drag.over = null; }
  const rackTops = () => new Map($$("#rack .rule").map((el) => [el.dataset.id, el.getBoundingClientRect().top]));
  function flipRack(before) {
    if (reduceMotion) return;
    for (const el of $$("#rack .rule")) {
      const top = before.get(el.dataset.id); if (top == null) continue;
      const dy = top - el.getBoundingClientRect().top;
      if (dy) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
  }

  /* ——— One-line summaries ———
     Claude writes a short line for each rule, all rules in one quick request. It's written again when
     the rule's checks or destination change, unless the person wrote it. Without Claude, cards show
     the checks cut to two lines. */
  const sumKey = (r) => "s" + E.hashStr(JSON.stringify([r.folder, r.scope, r.when, r.action.op, r.action.to, r.action.rename, !!r.action.classify, !!r.action.unzip]));
  const ruleText = (r) => `${sentenceEl(r, { detail: true }).textContent.replace(/\.$/, "")}, ${E.describeAction(r)}.${r.scope === "all" ? " It also sorts files already in the folder." : ""}`;
  const Sum = { busy: false, off: false, timer: 0 };
  function scheduleSummaries(ms = 1500) { clearTimeout(Sum.timer); Sum.timer = setTimeout(refreshSummaries, ms); }
  async function refreshSummaries() {
    if (!S.sample || Sum.busy || Sum.off) return;
    const todo = S.rules.filter((r) => !r.summaryManual && r.when.length && r.summaryKey !== sumKey(r)).slice(0, 15);
    if (!todo.length) return;
    Sum.busy = true;
    try {
      const input = `Write a one-line summary of each file-sorting rule below, for the list of rules in a Mac app. Each at most 60 characters, plain English, sentence case, no full stop. Say what files it catches and where they go, in everyday words, with "→" before the destination folder. Leave out the watched folder, long extension lists and technical details such as XML namespaces or column names; name formats or document types instead. If Claude decides per file, say what it decides.
Examples: "Product feeds (Google, Meta, Yandex, TikTok) → feeds", "Passports, IDs and other personal documents → documents", "PDFs, sorted by Claude into docs subfolders", "Installers older than two weeks → Trash"

Rules:
${todo.map((r, i) => `${i + 1}. “${r.name}”: ${ruleText(r)}`).join("\n")}

Reply with only JSON: {"summaries":[{"rule":1,"text":"the line"}]}`;
      const out = await S.sample.json(input, quickOpts());
      let n = 0;
      for (const x of (out && Array.isArray(out.summaries) && out.summaries) || []) {
        const r = todo[Number(x.rule) - 1];
        const t = typeof x.text === "string" ? x.text.replace(/\s+/g, " ").trim().replace(/\.$/, "").slice(0, 100) : "";
        if (!r || !t || r.summaryManual || !S.rules.includes(r)) continue;
        r.summary = t; r.summaryKey = sumKey(r); n++;
      }
      if (n) { save(); if (S.view === "rules") renderRack(); }
    } catch (e) {
      if (STOP_CODES.includes(e && e.code)) Sum.off = true; // not this session; cards keep the checks
    } finally { Sum.busy = false; }
  }

  function renderRack(first) {
    const rack = $("#rack");
    if (!S.rules.length) {
      rack.replaceChildren(h("div", { class: "empty" },
        h("div", { class: "holes", "aria-hidden": "true" }, ...Array.from({ length: 6 }, () => h("span"))),
        h("div", null,
          h("h3", null, "No rules yet"),
          h("p", null, "Describe what to sort in the box above, or start from one of the examples. Every rule shows a dry run of the files in its folder before anything moves."))));
      return;
    }
    rack.replaceChildren(...S.rules.map((r, i) => ruleCard(r, i, first)));
  }

  function setRuleOn(rule, on) {
    rule.on = on;
    const left = on ? 0 : pruneWaiting();
    save(); renderRack(); renderFolders(); renderCounts(); renderWaiting(); updateTray();
    toast(on ? `${rule.name} is on. ${rule.scope === "all" ? "Files already" : "New files"} in ${folderName(rule.folder)} will be sorted.` : `${rule.name} is off.${left ? ` ${plural(left, "file")} no longer wait for ${AI()}.` : ""}`);
    if (on) { if (rule.scope === "all") requestSweep(rule.folder); else tick(); }
  }

  /* Swaps a rule with its neighbour among the rules of the same folder. */
  function moveRule(rule, dir) {
    const mates = S.rules.filter((r) => r.folder === rule.folder);
    const other = mates[mates.indexOf(rule) + dir];
    if (!other) return;
    const tops = rackTops();
    const i = S.rules.indexOf(rule), j = S.rules.indexOf(other);
    S.rules[i] = other; S.rules[j] = rule;
    save(); renderRack(); flipRack(tops);
    $(`#rack .rule[data-id="${CSS.escape(rule.id)}"] .rule-tools .btn:${dir < 0 ? "first-child" : "last-child"}`)?.focus();
  }

  function renderDemoBanner() {
    const b = $("#demoBanner");
    b.hidden = false;
    const sim = h("button", { class: "btn small primary", type: "button" }, "Simulate a download");
    sim.addEventListener("click", () => { const n = S.io.simulateArrival(); toast(`${n} landed in Downloads`); if (S.view !== "rules") setView("rules"); });
    const row = h("div", { class: "row" }, sim);
    b.replaceChildren(h("p", null, h("b", null, "Demo with example files. "), "Nothing on your computer is touched here. Install Sorta as an app to sort your real folders."), row);
    const inst = S.desktop && S.desktop.install;
    if (inst) inst.state().then((st) => {
      if (st === "available") {
        const ib = h("button", { class: "btn small", type: "button" }, "Install as app");
        ib.addEventListener("click", () => inst.request().then((r) => { if (r === "installed") toast("Sorta is installing. Open it from your Dock or Applications."); }).catch((e) => toast(e.message, { err: true })));
        row.append(ib);
      } else if (st === "installed") row.append(h("span", { class: "where" }, "Installed. Open Sorta from your Dock."));
    }).catch(() => {});
  }

  // ------------------------------------------------------------------ waiting & activity
  /* What a "Claude decides" check sends for this file (see digest and imageFor). */
  function claudeSees(name, size) {
    const e = E.extOf(name), pics = S.images && S.mode === "app";
    if (/^(pdf|heic|heif|tif|tiff)$/.test(e)) return pics ? `${AI()} sees the first page as a picture` : `${AI()} sees the name and size`;
    if (/^(png|jpg|jpeg|gif|webp)$/.test(e)) return pics && size < 5 * 1048576 ? `${AI()} sees the picture` : `${AI()} sees the name and size`;
    if (E.isArchiveName(name)) return `${AI()} sees the list of files inside`;
    if (["image", "video", "audio", "installer", "font"].includes(E.kindOf(name))) return `${AI()} sees the name and size`;
    return `${AI()} sees the start of the text`;
  }
  function waitingExample() {
    const p = E.PRESETS.find((x) => x.key === "invoices");
    const tryBtn = h("button", { class: "btn small", type: "button" }, "Try the Invoices rule");
    tryBtn.addEventListener("click", () => { setView("rules"); openEditor(E.normalizeRule(clone(p.rule)).rule, { isNew: true }); });
    return h("li", { class: "example" },
      h("p", { class: "example-intro" }, `Nothing is waiting. A file lands here when it passes a rule's exact checks and the rule also asks ${AI()} a question. For example, a rule that files invoices: the extension is checked right away, but only ${AI()} can tell an invoice from any other PDF.`),
      h("div", { class: "example-row", "aria-hidden": "true" }, extBadge("invoice_INV-2041.pdf"),
        h("div", { class: "meta" }, h("b", null, "invoice_INV-2041.pdf"), h("small", null, "Downloads · 117 KB · rule “Invoices”"),
          h("span", { class: "q-chip" }, `${AI()} decides: Is this an invoice, a bill or a receipt?`), h("span", { class: "sees" }, `${AI()} sees the first page as a picture`)),
        h("div", { class: "acts" }, h("button", { class: "btn small", type: "button", disabled: true, tabIndex: -1 }, "Ask"), h("button", { class: "btn small ghost", type: "button", disabled: true, tabIndex: -1 }, "Leave"))),
      h("div", { class: "example-foot" }, h("span", null, `Press Ask and ${AI()} answers yes or no. Yes moves it to invoices/2026, no leaves it where it is. ${AI()}'s reason shows in Activity.`), tryBtn));
  }

  function renderWaiting() {
    const ul = $("#waitingList");
    if (S.askPlan && !S.waiting.length) S.askPlan = null;
    renderAskHead(); // the empty state explains things instead of the header text
    renderCounts();
    if (!S.waiting.length) { ul.replaceChildren(waitingExample()); return; }
    ul.replaceChildren(...S.waiting.map((w, i) => {
      const rule = S.rules.find((r) => r.id === w.ruleId);
      const qs = rule ? E.aiQuestions(rule) : [];
      const cl = rule && rule.action.classify;
      const catNames = cl ? subfoldersFor(rule).map((c) => c.name) : [];
      return h("li", { style: `--i:${i}`, "data-key": w.key }, extBadge(w.name),
        h("div", { class: "meta" }, h("b", null, w.name), h("small", null, `${folderName(w.folder)} · ${fmtSize(w.size)} · rule “${rule ? rule.name : "removed"}”`),
          qs[0] ? h("span", { class: "q-chip", title: qs.join("\n") }, `${AI()} decides: ` + qs[0] + (qs.length > 1 ? ` (+${qs.length - 1})` : "")) : null,
          cl ? h("span", { class: "q-chip cat", title: catNames.concat(cl.other).join("\n") }, `${AI()} picks the subfolder of ${rule.action.to.split("{category}")[0].replace(/\/+$/, "") || folderName(rule.folder)}: ` +
            (catNames.length ? catNames.slice(0, 4).join(", ") + (catNames.length > 4 ? ` +${catNames.length - 4}` : "") + (cl.grow ? " or a new one" : `, ${cl.other}`) : "it names them itself")) : null,
          rule && E.needsTitle(rule) ? h("span", { class: "q-chip cat" }, `${AI()} gives it a clear name`) : null,
          h("span", { class: "sees" }, claudeSees(w.name, w.size))),
        h("div", { class: "acts" },
          h("button", { class: "btn small", type: "button", onclick: (e) => { if (!S.ask) askClaude([w], e.currentTarget); } }, "Ask"),
          h("button", { class: "btn small ghost", type: "button", title: "Leave it where it is", onclick: () => {
            S.waiting = S.waiting.filter((x) => x !== w);
            S.skip[w.folder] = S.skip[w.folder] || {}; S.skip[w.folder][w.name] = 1;
            save(); renderWaiting(); updateTray();
          } }, "Leave")));
    }));
  }

  /* ——— Folder report ———
     What's at the top of a watched folder: how much, what kind, how long it's been there, the
     biggest files and the exact copies. Copies are found by size first, then by SHA-256, and only
     files of the same size are read (smallest first, up to 3 GB of reading in all). */
  const REP = { folder: "", data: null, token: 0 };
  const KIND_NAMES = { image: "Images", video: "Videos", audio: "Audio", document: "Documents", spreadsheet: "Spreadsheets", presentation: "Presentations", archive: "Archives", installer: "Installers", code: "Code", font: "Fonts", design: "Design files", other: "Other" };
  async function buildReport(folder, progress) {
    const dir = S.io.expand(folder);
    sizeIdx.delete(dir);
    const [files, entries] = await Promise.all([folderSizes(dir), S.io.list(dir)]);
    const now = Date.now(), D = 864e5;
    const kinds = new Map();
    for (const f of files) {
      const k = E.kindOf(f.name) || (E.isArchiveName(f.name) ? "archive" : "other");
      const x = kinds.get(k) || { kind: k, n: 0, bytes: 0 };
      x.n++; x.bytes += f.size; kinds.set(k, x);
    }
    const AGES = [["This week", 7], ["This month", 30], ["1 to 6 months", 182], ["6 to 12 months", 365], ["Over a year", Infinity]];
    const ages = AGES.map(([label]) => ({ label, n: 0, bytes: 0 }));
    for (const f of files) { const i = AGES.findIndex(([, max]) => (now - f.born) / D < max); ages[i].n++; ages[i].bytes += f.size; }
    const bySize = new Map();
    for (const f of files) if (f.size && f.size <= HASH_MAX) { const a = bySize.get(f.size) || []; a.push(f); bySize.set(f.size, a); }
    const groups = [...bySize.values()].filter((a) => a.length > 1).sort((a, b) => a[0].size - b[0].size);
    const toRead = groups.reduce((n, a) => n + a.length, 0);
    const copies = [];
    let done = 0, read = 0, cut = false;
    for (const g of groups) {
      if (read + g[0].size * g.length > 3 * 1073741824) { cut = true; break; }
      const byHash = new Map();
      for (const f of g) {
        const x = await hashOf(E.joinPath(dir, f.name), { size: f.size, mtimeMs: f.mtimeMs });
        done++; read += f.size;
        if (done % 8 === 0) progress(`Comparing files of the same size: ${done} of ${toRead}`);
        if (x) byHash.set(x, (byHash.get(x) || []).concat(f));
      }
      for (const a of byHash.values()) {
        if (a.length < 2) continue;
        a.sort((x, y) => x.born - y.born || x.name.length - y.name.length || (x.name < y.name ? -1 : 1));
        copies.push({ keep: a[0], extra: a.slice(1), size: a[0].size });
      }
    }
    copies.sort((a, b) => b.size * b.extra.length - a.size * a.extra.length);
    return {
      folder, t: Date.now(), files: files.length, total: files.reduce((n, f) => n + f.size, 0),
      folders: entries.filter((e) => e.isDirectory && !e.name.startsWith(".")).length,
      kinds: [...kinds.values()].sort((a, b) => b.bytes - a.bytes), ages,
      biggest: files.slice().sort((a, b) => b.size - a.size).slice(0, 8),
      oldInstallers: files.filter((f) => E.kindOf(f.name) === "installer" && now - f.born > 14 * D),
      copies, cut, unread: toRead - done,
    };
  }
  async function renderReport() {
    const box = $("#reportBox");
    const folders = watchedFolders();
    if (!folders.includes(REP.folder)) { REP.folder = folders[0] || ""; REP.data = null; }
    const pick = h("select", { class: "field", id: "repFolder", "aria-label": "Folder" }, ...folders.map((f) => h("option", { value: f, selected: f === REP.folder }, `${folderName(f)} · ${f}`)));
    pick.addEventListener("change", () => { REP.folder = pick.value; REP.data = null; renderReport(); });
    const again = h("button", { class: "btn small", type: "button", onclick: () => { REP.data = null; renderReport(); } }, "Look again");
    const head = h("div", { class: "rep-head" }, pick, again);
    if (!REP.folder) { box.replaceChildren(h("div", { class: "rep-card" }, h("p", null, "Watch a folder first."))); return; }
    if (!REP.data || REP.data.folder !== REP.folder) {
      const prog = h("span", null, `Looking at the files in ${folderName(REP.folder)}…`);
      again.disabled = true;
      box.replaceChildren(head, h("div", { class: "rep-card rep-loading" }, h("i", { class: "rep-pulse" }), prog));
      const token = ++REP.token, folder = REP.folder;
      const data = await buildReport(folder, (msg) => { if (token === REP.token) prog.textContent = msg; }).catch((e) => ({ folder, error: e.message }));
      if (token !== REP.token) return;
      REP.data = data;
      if (S.view !== "report") return;
      again.disabled = false;
    }
    box.replaceChildren(head, ...reportCards(REP.data));
  }
  function reportCards(d) {
    if (d.error) return [h("div", { class: "rep-card" }, h("p", null, `Sorta couldn't look at ${folderName(d.folder)}: ${d.error}`))];
    const stat = (big, small) => h("div", { class: "ap-stat" }, h("b", null, big), h("small", null, small));
    const extraN = d.copies.reduce((n, c) => n + c.extra.length, 0), extraB = d.copies.reduce((n, c) => n + c.size * c.extra.length, 0);
    const bars = (rows, label) => {
      const max = Math.max(1, ...rows.map((r) => r.bytes));
      return h("ul", { class: "rep-bars" }, ...rows.map((r, i) => h("li", { style: `--i:${i}` },
        h("span", { class: "rb-name" }, label(r)),
        h("span", { class: "rb-track" }, h("i", { style: `--w:${Math.max(1.5, (r.bytes / max) * 100).toFixed(1)}%` })),
        h("span", { class: "rb-num" }, `${r.n.toLocaleString()} · ${fmtSize(r.bytes)}`))));
    };
    const reveal = (name) => h("button", { class: "btn small ghost icon", type: "button", title: "Show in Finder", "aria-label": "Show " + name + " in Finder", onclick: () => S.io.reveal(E.joinPath(S.io.expand(d.folder), name)).catch((e) => toast(e.message, { err: true })) }, svg(ICON.eye));
    const presetBtn = (key, label) => h("button", { class: "btn small", type: "button", onclick: () => {
      const p = E.PRESETS.find((x) => x.key === key);
      setView("rules");
      openEditor(E.normalizeRule({ ...clone(p.rule), folder: d.folder }).rule, { isNew: true });
    } }, label);
    const cards = [
      h("div", { class: "rep-card" },
        h("div", { class: "ap-stats" }, stat(d.files.toLocaleString(), d.files === 1 ? "file at the top" : "files at the top"), stat(fmtSize(d.total), "in all"),
          stat(extraN.toLocaleString(), extraN === 1 ? "exact copy" : "exact copies"), stat(fmtSize(extraB), "the copies take")),
        h("p", { class: "sub-note" }, `Only the top level of ${folderName(d.folder)} counts; its ${plural(d.folders, "folder")} aren't opened. Looked ${fmtAgo(d.t)}.`)),
      h("div", { class: "rep-card" }, h("h2", null, "What kind"), bars(d.kinds, (r) => KIND_NAMES[r.kind] || r.kind)),
      h("div", { class: "rep-card" }, h("h2", null, "How long they've been here"), bars(d.ages.filter((a) => a.n), (r) => r.label)),
    ];
    // exact copies
    const shown = d.copies.slice(0, 12);
    cards.push(h("div", { class: "rep-card" },
      h("div", { class: "rep-title" }, h("h2", null, "Exact copies"), extraN ? presetBtn("copies", "Make a rule that trashes them") : null),
      extraN
        ? h("p", null, `${plural(extraN, "file")} ${extraN === 1 ? "is a byte-for-byte copy" : "are byte-for-byte copies"} of another file here. The rule keeps the one that arrived first and moves the others to the Trash, after a dry run.`)
        : h("p", null, d.cut ? "None among the files Sorta compared." : "None. Every file here is different."),
      shown.length ? h("ul", { class: "rep-list" }, ...shown.map((c) => h("li", null, extBadge(c.keep.name),
        h("span", { class: "rl-name" }, h("b", { title: c.keep.name }, c.keep.name), h("small", { title: c.extra.map((x) => x.name).join("\n") }, `${plural(c.extra.length, "copy", "copies")}: ${c.extra.map((x) => x.name).slice(0, 3).join(", ")}${c.extra.length > 3 ? "…" : ""}`)),
        h("b", { class: "rl-size" }, fmtSize(c.size * c.extra.length)), reveal(c.extra[0].name)))) : null,
      d.copies.length > shown.length ? h("p", { class: "sub-note" }, `And ${plural(d.copies.length - shown.length, "more file")} with copies.`) : null,
      d.cut ? h("p", { class: "sub-note" }, `${d.unread.toLocaleString()} files weren't compared, to keep the reading under 3 GB. The rule checks them as it goes.`) : null,
      h("p", { class: "sub-note" }, "Files over 256 MB are never compared.")));
    // old installers
    if (d.oldInstallers.length) {
      const b = d.oldInstallers.reduce((n, f) => n + f.size, 0);
      cards.push(h("div", { class: "rep-card" },
        h("div", { class: "rep-title" }, h("h2", null, "Old installers"), presetBtn("old-installers", "Make a rule that trashes them")),
        h("p", null, `${plural(d.oldInstallers.length, "installer")} (.dmg, .pkg and the like) arrived more than two weeks ago and take ${fmtSize(b)}. Once an app is installed, its installer is rarely needed again.`)));
    }
    cards.push(h("div", { class: "rep-card" }, h("h2", null, "Biggest files"),
      h("ul", { class: "rep-list" }, ...d.biggest.map((f) => h("li", null, extBadge(f.name),
        h("span", { class: "rl-name" }, h("b", { title: f.name }, f.name), h("small", null, "arrived " + fmtAgo(f.born))),
        h("b", { class: "rl-size" }, fmtSize(f.size)), reveal(f.name))))));
    return cards;
  }

  function renderActivity() {
    const ul = $("#activityList");
    renderCounts();
    for (const b of $$("#view-activity .seg button")) b.setAttribute("aria-pressed", String(b.dataset.tab === S.actTab));
    $("#activityHint").textContent = S.actTab === "sorted" ? "Undo puts a file back where it was, and Sorta leaves it there." : "Every new file Sorta noticed, including the ones no rule took, and why.";
    if (S.actTab === "arrivals") return renderArrivals(ul);
    if (!S.activity.length) { ul.replaceChildren(h("li", { class: "empty-row" }, "Nothing yet. Every file Sorta moves shows up here with an Undo.")); return; }
    const shown = S.activity.slice(0, 200);
    const batchSize = {};
    for (const a of shown) if (a.batch && ["move", "copy", "trash"].includes(a.op)) batchSize[a.batch] = (batchSize[a.batch] || 0) + 1;
    const items = []; let lastDay = "", lastBatch = "";
    shown.forEach((a, i) => {
      const d = dayLabel(a.t);
      if (d !== lastDay) { items.push(h("li", { class: "day" }, d)); lastDay = d; lastBatch = ""; }
      if (a.batch && a.batch !== lastBatch && batchSize[a.batch] > 1) {
        const open = S.activity.filter((x) => x.batch === a.batch && !x.undone && ["move", "copy", "trash"].includes(x.op)).length;
        const ub = h("button", { class: "btn small", type: "button" }, svg(ICON.undo), `Undo all ${open}`);
        ub.addEventListener("click", () => undoBatch(a.batch, ub));
        items.push(h("li", { class: "batch" }, h("span", { class: "batch-n" }, String(batchSize[a.batch])),
          h("div", { class: "meta" }, h("b", null, a.batchLabel || "Sorted together"), h("small", null, `${fmtTime(a.t)} · ${folderName(a.folder)}`)),
          open ? ub : h("span", { class: "where" }, "All undone")));
      }
      lastBatch = a.batch || "";
      if (a.op === "error" || a.op === "skip") {
        items.push(h("li", { class: a.op === "error" ? "failed" : "skipped", style: `--i:${i}` }, extBadge(a.name), h("div", { class: "meta" }, h("b", null, a.name), h("small", null, `${fmtTime(a.t)} · ${a.rule}: ${a.op === "skip" ? "left in place. " : ""}${a.error}`)), h("span")));
        return;
      }
      const acts = h("div", { class: "acts" });
      if (!a.undone) {
        if (a.op !== "trash") acts.append(h("button", { class: "btn small ghost icon", type: "button", title: "Show in Finder", "aria-label": "Show " + a.newName, onclick: () => S.io.reveal(a.unpacked || a.to).catch((e) => toast(e.message, { err: true })) }, svg(ICON.eye)));
        acts.append(h("button", { class: "btn small", type: "button", onclick: () => undo(a) }, svg(ICON.undo), "Undo"));
      } else acts.append(h("span", { class: "where" }, "Undone"));
      const where = a.op === "trash" ? ["moved to the Trash"]
        : [`${a.op === "copy" ? "copied" : "moved"} to `, h("span", { class: "mono" }, S.io.pretty(a.to).replace(/\/[^/]*$/, "/"))];
      const extras = [a.replaced ? " · replaced the older copy (it's in the Trash)" : "", a.unpacked ? " · unpacked" + (a.archiveTrashed ? ", archive in the Trash" : "") : "", a.note ? " · " + a.note : ""].join("");
      items.push(h("li", { class: a.undone ? "undone" : "", style: `--i:${i}` }, extBadge(a.name),
        h("div", { class: "meta" }, h("b", null, a.newName && a.newName !== a.name ? `${a.name} → ${a.newName}` : a.name),
          h("small", null, `${fmtTime(a.t)} · `, ...where, ` · ${a.rule}${extras}`)),
        acts));
    });
    ul.replaceChildren(...items);
  }

  const ARRIVAL_TEXT = { sorted: "Sorted by", get waiting() { return `Waiting for ${AI()} in`; }, none: "No rule took it", skipped: "Left in place by", error: "Couldn't sort with" };
  function renderArrivals(ul) {
    if (!S.arrivals.length) { ul.replaceChildren(h("li", { class: "empty-row" }, "No new files yet. Files that land in a watched folder show up here, sorted or not.")); return; }
    const items = []; let lastDay = "";
    S.arrivals.slice(0, 200).forEach((x, i) => {
      const d = dayLabel(x.t);
      if (d !== lastDay) { items.push(h("li", { class: "day" }, d)); lastDay = d; }
      const tone = x.result === "sorted" ? "ok" : x.result === "none" ? "none" : x.result === "waiting" ? "wait" : "bad";
      const label = x.result === "none" ? ARRIVAL_TEXT.none : `${ARRIVAL_TEXT[x.result] || x.result} ${x.rule || ""}`;
      const acts = h("div", { class: "acts" });
      const li = h("li", { class: "arrival " + tone, style: `--i:${i}` }, extBadge(x.name),
        h("div", { class: "meta" }, h("b", null, x.name), h("small", null, `${fmtTime(x.t)} · ${folderName(x.folder)} · `, h("span", { class: "res" }, label), x.why ? " · " + x.why : "")),
        acts);
      if (x.result === "none") {
        const whyBox = h("div", { class: "why", hidden: true },
          ...(x.reasons && x.reasons.length ? x.reasons.map((r) => h("div", { class: "ck n" }, h("i", null, "✗"), h("span", null, `${r.rule}: ${r.why.replace(/^Fails: /, "")}`))) : [h("div", { class: "ck s" }, h("i", null, "–"), h("span", null, "No rule was on for this folder."))]));
        const whyBtn = h("button", { class: "btn small ghost", type: "button", "aria-expanded": "false" }, "Why?");
        whyBtn.addEventListener("click", () => { whyBox.hidden = !whyBox.hidden; whyBtn.setAttribute("aria-expanded", String(!whyBox.hidden)); });
        acts.append(whyBtn, h("button", { class: "btn small", type: "button", onclick: () => openHelper({ folder: x.folder, pick: [x.name] }) }, "Make a rule"));
        li.append(whyBox);
      }
      items.push(li);
    });
    ul.replaceChildren(...items);
  }

  // ------------------------------------------------------------------ settings
  /* ——— AI provider (only in the Mac app) ———
     Claude Code on this Mac (personal builds only), the Anthropic API with the person's own key,
     or any OpenAI-compatible server. Keys go straight to the Keychain through mac/llm.js; the
     page only ever sees their last four characters. */
  const PROVIDERS = [["claude-code", "Claude Code on this Mac"], ["anthropic", "Anthropic API"], ["openai", "OpenAI-compatible"]];
  function aiProviderCard() {
    const cfg = S.aiCfg || { provider: "anthropic", openai: {}, keys: {}, presets: {} };
    const note = h("p", { class: "composer-note", hidden: true });
    const say = (text, err) => { note.hidden = !text; note.className = "composer-note" + (err ? " err" : ""); note.textContent = text || ""; };
    const refresh = async () => { S.aiCfg = await S.host.ai.get().catch(() => S.aiCfg); applyAiName(); renderAll(); updateTray(); renderSettings(); };
    const link = (url, text) => h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text);
    const seg = h("div", { class: "seg", role: "group", "aria-label": "AI provider" },
      ...PROVIDERS.filter(([v]) => v !== "claude-code" || cfg.personal).map(([v, t]) => h("button", {
        type: "button", "aria-pressed": String(cfg.provider === v),
        onclick: async () => {
          if (cfg.provider === v) return;
          try { await S.host.ai.set({ provider: v }); await refresh(); toast(`Sorta now asks ${t}.`); } catch (e) { toast(e.message, { err: true }); }
        },
      }, t)));
    const test = h("button", { class: "btn small", type: "button" }, "Check connection");
    test.addEventListener("click", async () => {
      test.classList.add("busy"); say("");
      try { const r = await S.host.ai.test(); say(`It works: ${r.model || "the model"} answered in ${(r.ms / 1000).toFixed(1)} s.`); }
      catch (e) { say(e.message, true); }
      finally { test.classList.remove("busy"); }
    });
    const keyForm = (name, label, hint, placeholder) => {
      const id = "aiKey-" + name, saved = cfg.keys && cfg.keys[name];
      const inp = h("input", { class: "field mono", id, type: "password", autocomplete: "off", spellcheck: false, placeholder: saved ? `Key ending ${saved} is saved. Paste another to replace it` : placeholder });
      const keep = h("button", { class: "btn small", type: "button", disabled: true }, "Save");
      const go = async () => {
        const k = inp.value.trim(); if (!k) return;
        keep.classList.add("busy");
        try { await S.host.ai.setKey(name, k); inp.value = ""; await refresh(); toast("Key saved, encrypted with the macOS Keychain."); }
        catch (e) { say(e.message, true); }
        finally { keep.classList.remove("busy"); }
      };
      inp.addEventListener("input", () => { keep.disabled = !inp.value.trim(); });
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
      keep.addEventListener("click", go);
      const drop = saved ? h("button", { class: "btn small ghost", type: "button", onclick: async () => { await S.host.ai.setKey(name, ""); await refresh(); toast("Key removed from this Mac."); } }, "Remove") : null;
      return h("div", { class: "key-form" },
        h("label", { class: "lbl", for: id }, label),
        h("div", { class: "key-row" }, h("div", { class: "key-field" }, inp), keep, drop),
        h("p", { class: "hint" }, ...hint));
    };
    let body;
    if (cfg.provider === "claude-code") {
      const st = h("div", { class: "read-box" }, h("p", null, "Looking for Claude Code…"));
      S.host.ai.claudeStatus().then((s) => {
        if (!s.found) { st.replaceChildren(h("p", null, h("b", null, "Claude Code isn't installed on this Mac. "), "Install it from ", link("https://claude.com/claude-code", "claude.com/claude-code"), ", then press Check connection.")); return; }
        const signIn = h("button", { class: "btn small", type: "button", onclick: async () => { try { await S.host.ai.claudeLogin(); toast("Terminal opened. Sign in there, then press Check again.", { ms: 8000 }); } catch (e) { toast(e.message, { err: true }); } } }, "Sign in…");
        const again = h("button", { class: "btn small ghost", type: "button", onclick: () => renderSettings() }, "Check again");
        st.replaceChildren(
          h("p", null, h("b", null, s.loggedIn ? "Ready. " : "Not signed in yet. "), `Claude Code ${s.version || ""} is at `, h("code", null, s.path), s.loggedIn ? ` and signed in${s.authMethod === "claude.ai" ? " with a Claude plan" : ""}.` : "."),
          ...(s.loggedIn ? [] : [h("div", { class: "row" }, signIn, again)])); // replaceChildren() would print a null
      }).catch((e) => st.replaceChildren(h("p", null, e.message)));
      body = [st, h("p", null, "Sorta runs your own Claude Code with no tools and without your settings, plugins, hooks or CLAUDE.md files, and sends it only Sorta's question. This choice is only in your personal build of Sorta.")];
    } else if (cfg.provider === "anthropic") {
      body = [keyForm("anthropic", "Anthropic API key", ["Create one at ", link("https://platform.claude.com/settings/keys", "platform.claude.com"), ". It stays on this Mac, encrypted with the Keychain, and Sorta's requests are billed to it."], "sk-ant-…")];
    } else {
      const o = cfg.openai || {}, presets = cfg.presets || {};
      const pre = h("select", { class: "field", id: "aiPreset" }, ...Object.entries(presets).map(([k, p]) => h("option", { value: k, selected: o.preset === k }, p.label)));
      const base = h("input", { class: "field mono", id: "aiBase", value: o.baseUrl || "", placeholder: "https://…/v1", spellcheck: false });
      const dm = h("input", { class: "field mono", id: "aiDraftModel", value: o.draftModel || "", placeholder: "e.g. anthropic/claude-sonnet-4.5", spellcheck: false });
      const rm = h("input", { class: "field mono", id: "aiReadModel", value: o.readModel || "", placeholder: "one that can see pictures", spellcheck: false });
      const put = async (patch) => { try { await S.host.ai.set({ openai: patch }); S.aiCfg = await S.host.ai.get(); } catch (e) { say(e.message, true); } };
      pre.addEventListener("change", async () => { const p = presets[pre.value]; await put({ preset: pre.value, ...(p && p.baseUrl ? { baseUrl: p.baseUrl } : {}) }); renderSettings(); });
      base.addEventListener("change", () => { const v = base.value.trim(); put({ baseUrl: v, preset: Object.keys(presets).find((k) => presets[k].baseUrl && presets[k].baseUrl === v) || "custom" }); });
      dm.addEventListener("change", () => put({ draftModel: dm.value.trim() }));
      rm.addEventListener("change", () => put({ readModel: rm.value.trim() }));
      body = [
        h("div", { class: "set-row" }, h("div", null, h("label", { class: "lbl", for: "aiPreset" }, "Server"), pre), h("div", null, h("label", { class: "lbl", for: "aiBase" }, "Address"), base)),
        h("div", { class: "set-row" }, h("div", null, h("label", { class: "lbl", for: "aiDraftModel" }, "Model for writing rules"), dm), h("div", null, h("label", { class: "lbl", for: "aiReadModel" }, "Model for reading files"), rm)),
        keyForm("openai", (presets[o.preset] || {}).needsKey ? "API key" : "API key, if the server needs one", ["Stays on this Mac, encrypted with the Keychain. Ollama and LM Studio on this Mac need none."], "sk-…"),
        h("p", null, `“${AI()} decides” checks on pictures and PDFs send an image, so the model for reading files has to accept images. Leave it empty to use the model for writing rules.`),
      ];
    }
    return h("div", { class: "set-card", id: "aiCard" },
      h("h2", null, "AI provider"),
      h("p", null, `Who writes your rules, answers “${AI()} decides” questions, names files and writes the rule summaries.`),
      seg, ...body, h("div", { class: "set-line" }, h("span"), test), note);
  }

  /* ——— Updates (only in the Mac app) ———
     mac/updater.js checks the GitHub releases; this card shows where it stands and its buttons. */
  let paintUpdates = () => {};
  function updatesCard() {
    const card = h("div", { class: "set-card", id: "updCard" });
    const act = (label, fn, primary) => {
      const b = h("button", { class: "btn small" + (primary ? " primary" : ""), type: "button" }, label);
      b.addEventListener("click", async () => {
        b.classList.add("busy");
        try { const r = await fn(); if (r && r.status) S.update = r; }
        catch (e) { toast(e.message, { err: true, ms: 8000 }); }
        finally { b.classList.remove("busy"); paint(); }
      });
      return b;
    };
    const paint = () => {
      const u = S.update || { status: "idle", current: (S.hostInfo && S.hostInfo.version) || "", auto: false };
      const L = u.latest, U = S.host.update;
      const release = () => act("Release page", () => U.openRelease());
      let line = "", actions = [];
      if (u.status === "checking") line = "Checking GitHub for a new version…";
      else if (u.status === "latest") line = "This is the newest version.";
      else if (u.status === "available" && L) {
        line = `Sorta ${L.version} is available.`;
        actions = u.personal || !u.canInstall ? [release()] : [act("Download and install", () => U.download(), true), release()];
      } else if (u.status === "downloading" && L) line = `Downloading Sorta ${L.version}… ${Math.round((u.progress || 0) * 100)}%`;
      else if (u.status === "ready" && L) { line = `Sorta ${L.version} is ready to install.`; actions = [act("Restart to update", () => U.install(), true)]; }
      else if (u.status === "error") line = u.error || "The last check didn't work.";
      else line = u.lastCheck ? "Last checked " + new Date(u.lastCheck).toLocaleString() + "." : "Not checked yet.";
      if (!["checking", "downloading"].includes(u.status)) actions.push(act("Check now", () => U.check()));
      const autoSw = h("button", { class: "switch", type: "button", role: "switch", "aria-checked": String(!!u.auto), "aria-label": "Update automatically", disabled: !!u.personal });
      autoSw.addEventListener("click", async () => { try { S.update = await U.setAuto(!u.auto); } catch (e) { toast(e.message, { err: true }); } paint(); });
      // replaceChildren() would print a null as "null"; the parts that aren't shown are left out
      card.replaceChildren(...[
        h("h2", null, "Updates"),
        h("div", { class: "set-line" },
          h("span", null, `Sorta ${u.current || ""}`, h("small", { class: "sub-note" + (u.status === "error" ? " err" : "") }, line)),
          h("div", { class: "upd-btns" }, ...actions)),
        u.status === "downloading" ? h("div", { class: "upd-bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round((u.progress || 0) * 100)) }, h("i", { style: `--p:${Math.round((u.progress || 0) * 100)}%` })) : null,
        L && L.notes && ["available", "downloading", "ready"].includes(u.status) ? h("details", { class: "upd-notes" }, h("summary", null, `What's new in ${L.version}`), h("p", null, L.notes)) : null,
        h("div", { class: "set-line" },
          h("span", null, "Update automatically", h("small", { class: "sub-note" }, u.personal
            ? "This is a personal build: it only tells you about new versions. Build them with npm run dist:personal."
            : "Sorta checks GitHub a few times a day, downloads a new version in the background and puts it in place when you quit or restart Sorta. Off: it only checks when you press Check now.")),
          autoSw),
        !u.personal && !u.canInstall && u.why ? h("p", { class: "sub-note" }, u.why) : null].filter(Boolean));
    };
    paint();
    paintUpdates = () => { if (card.isConnected) paint(); };
    return card;
  }

  function renderSettings() {
    const box = $("#settingsBox");
    const app = S.mode === "app";
    // dictation
    const model = h("select", { class: "field", id: "groqModel" },
      ...[["whisper-large-v3-turbo", "Whisper large v3 turbo (fast)"], ["whisper-large-v3", "Whisper large v3 (most accurate)"]].map(([v, t]) => h("option", { value: v, selected: S.settings.groqModel === v }, t)));
    model.addEventListener("change", () => { S.settings.groqModel = model.value; save(); });
    const LANGS = [["", "Detect automatically"], ["en", "English"], ["ru", "Russian"], ["es", "Spanish"], ["pt", "Portuguese"], ["de", "German"], ["fr", "French"], ["uk", "Ukrainian"]];
    const lang = h("select", { class: "field", id: "groqLang" }, ...LANGS.map(([v, t]) => h("option", { value: v, selected: S.settings.groqLang === v }, t)));
    lang.addEventListener("change", () => { S.settings.groqLang = lang.value; save(); });
    const mic = h("select", { class: "field", id: "micPick", disabled: !(app && S.io.tools.ffmpeg) },
      h("option", { value: "" }, "The one macOS uses by default"),
      S.settings.micName ? h("option", { value: S.settings.micName, selected: true }, S.settings.micName) : null);
    mic.addEventListener("change", () => { S.settings.micName = mic.value; save(); toast(mic.value ? `Dictation records from “${mic.value}”.` : "Dictation records from the microphone macOS uses by default."); });
    if (app) listMics().then((list) => {
      for (const m of list) if (m.name !== S.settings.micName) mic.append(h("option", { value: m.name }, m.name));
      if (S.settings.micName && !list.some((m) => m.name === S.settings.micName)) mic.options[1].textContent = S.settings.micName + " (not connected)";
    });
    const keyState = S.groq.saved
      ? h("div", { class: "set-line key-ok" }, h("span", { class: "ok-note" }, `✓ Key saved, ending in …${S.groq.tail}`),
          h("button", { class: "btn small danger", type: "button", onclick: async () => { await S.io.remove(groqAuthPath()).catch(() => {}); S.groq = { saved: false, tail: "" }; renderSettings(); toast("Groq key removed."); } }, "Remove key"))
      : null;
    const dict = h("div", { class: "set-card", id: "dictationCard" },
      h("h2", null, "Dictation with Groq"),
      h("p", null, "Press the microphone next to the rule box, speak, and press it again. Sorta records on this computer, sends the recording to Groq's Whisper, and puts the words in the box."),
      !app ? h("div", { class: "notes" }, h("p", null, "Keys and dictation work in the installed app. This demo can't reach your Mac.")) : null,
      keyState,
      groqKeyForm(),
      h("div", { class: "set-row" }, h("div", null, h("label", { class: "lbl", for: "groqModel" }, "Model"), model), h("div", null, h("label", { class: "lbl", for: "groqLang" }, "Language you speak"), lang)),
      h("div", null, h("label", { class: "lbl", for: "micPick" }, "Microphone"), mic),
      app ? h("p", { class: "hint" }, "Sorta records with the app window's recorder, or with ffmpeg if the window can't record or you picked a microphone here" + (S.io.tools.ffmpeg ? ` (ffmpeg found at ${S.io.tools.ffmpeg}).` : " (ffmpeg not found; install it with brew install ffmpeg).") + " If the bars stay flat while you speak, the microphone hears nothing: pick another one.") : null);
    // watching
    const interval = h("select", { class: "field", id: "interval" }, ...[2, 3, 5, 10, 30].map((s) => h("option", { value: s, selected: Number(S.settings.interval) === s }, `Every ${s} seconds`)));
    interval.addEventListener("change", () => { S.settings.interval = Number(interval.value); save(); startWatcher(); });
    const copiesSw = h("button", { class: "switch", type: "button", role: "switch", "aria-checked": String(!!S.settings.trashCopies), "aria-label": "Trash exact copies" });
    copiesSw.addEventListener("click", () => { S.settings.trashCopies = !S.settings.trashCopies; copiesSw.setAttribute("aria-checked", String(S.settings.trashCopies)); save(); });
    const notif = h("button", { class: "switch", type: "button", role: "switch", "aria-checked": String(!!S.settings.notify), "aria-label": "Notifications" });
    notif.addEventListener("click", async () => {
      S.settings.notify = !S.settings.notify; notif.setAttribute("aria-checked", String(S.settings.notify)); save();
      if (S.settings.notify && app && (await permState("notifications")) === "prompt") S.desktop.permissions.request(["notifications"]).catch(() => {});
    });
    const loginSw = h("button", { class: "switch", type: "button", role: "switch", "aria-checked": "false", "aria-label": "Open Sorta when you log in", disabled: !(app && S.io.setLogin) });
    if (app && S.io.loginState) S.io.loginState().then((on) => loginSw.setAttribute("aria-checked", String(!!on)));
    loginSw.addEventListener("click", async () => {
      const on = loginSw.getAttribute("aria-checked") !== "true";
      try { await S.io.setLogin(on); loginSw.setAttribute("aria-checked", String(on)); toast(on ? "Sorta will open when you log in, so watching keeps going after a restart." : "Sorta won't open at login."); }
      catch (e) { toast(e.message, { err: true, ms: 7000 }); }
    });
    const watch = h("div", { class: "set-card" },
      h("h2", null, "Watching"),
      h("div", { class: "set-line" }, h("span", null, "Open Sorta when you log in", h("small", { class: "sub-note" }, app ? "Adds a login item that opens the app quietly in the menu bar." : "Works in the installed app.")), loginSw),
      h("p", null, "Sorta checks the top level of each folder that has a rule turned on. Files that were already there are left alone unless a rule is set to sort existing files too. Watching stops when you quit Sorta; closing the window keeps it running in the menu bar."),
      h("div", { class: "set-row" }, h("div", null, h("label", { class: "lbl", for: "interval" }, "Look for new files"), interval)),
      h("div", { class: "set-line" }, h("span", null, "Notify me when a file is sorted"), notif),
      h("div", { class: "set-line" }, h("span", null, "Trash exact copies", h("small", { class: "sub-note" }, "When a file is moved into a folder that already holds a file with exactly the same contents, the new copy goes to the Trash instead of staying as “name (2)”. Undo brings it back.")), copiesSw));
    // claude
    const autoSw = h("button", { class: "switch", type: "button", role: "switch", "aria-checked": String(!!S.settings.autoAsk), "aria-label": `${AI()} checks new files by itself`, disabled: !S.sample });
    const autoCap = h("select", { class: "field", id: "autoCap" }, ...[25, 50, 100, 200, 500].map((n) => h("option", { value: n, selected: Number(S.settings.autoCap) === n }, `Up to ${n} files a day`)));
    autoCap.addEventListener("change", () => { S.settings.autoCap = Number(autoCap.value); save(); });
    autoSw.addEventListener("click", () => {
      S.settings.autoAsk = !S.settings.autoAsk; autoSw.setAttribute("aria-checked", String(S.settings.autoAsk)); save();
      toast(S.settings.autoAsk ? `${AI()} will check new files by itself. Files that were already there still wait for Ask ${AI()}.` : `New files wait for Ask ${AI()} again.`);
    });
    autoLeft();
    const autoCard = [
      h("div", { class: "set-line" }, h("span", null, `${AI()} checks new files by itself`, h("small", { class: "sub-note" }, `New files that need ${AI()} (a “${AI()} decides” question, a subfolder or a name) are checked about 12 seconds after they arrive, several to a request. Files that were already in the folder still wait for Ask ${AI()}.`)), autoSw),
      h("div", { class: "set-row" }, h("div", null, h("label", { class: "lbl", for: "autoCap" }, "Daily limit"), autoCap), h("div", null, h("span", { class: "lbl" }, "Today"), h("p", { class: "sub-note", style: "margin:6px 0 0" }, `${S.settings.autoCount || 0} checked automatically`))),
    ];
    const models = MODELS.filter((m) => m.tier !== "inherit" || S.modelTiers.includes("inherit"));
    const modelSel = (id, key) => {
      const s = h("select", { class: "field", id }, ...models.map((m) => h("option", { value: m.id, selected: S.settings[key] === m.id }, m.label)));
      s.addEventListener("change", () => { S.settings[key] = s.value; save(); });
      return s;
    };
    const effort = h("select", { class: "field", id: "claudeEffort" }, ...[["", "Automatic"], ["low", "Low · faster"], ["medium", "Medium"], ["high", "High · most careful"]].map(([v, t]) => h("option", { value: v, selected: (S.settings.claudeEffort || "") === v }, t)));
    effort.addEventListener("change", () => { S.settings.claudeEffort = effort.value; save(); });
    // in the Mac app the provider decides who answers; an OpenAI-compatible server brings its own models
    const prov = S.host ? (S.aiCfg && S.aiCfg.provider) || "anthropic" : "";
    const claudeModels = prov !== "openai";
    const planNote = !S.host ? `Calls use your ${AI()} plan. If a model isn't available on your plan, ${AI()} answers with the closest one instead. Larger models are slower and use more of your plan.`
      : prov === "anthropic" ? "Calls are billed to your Anthropic API key. Larger models are slower and cost more per request."
      : prov === "claude-code" ? "Calls count toward the Claude plan that Claude Code is signed in with. Larger models are slower and use more of it."
      : "Calls go to the server and models chosen under AI provider.";
    const claudeCard = h("div", { class: "set-card" },
      h("h2", null, AI()), // hints elsewhere point to "Settings → Claude" or "Settings → AI"
      claudeModels ? h("div", { class: "set-row" },
        h("div", null, h("label", { class: "lbl", for: "claudeDraft" }, "Writing rules and prompts"), modelSel("claudeDraft", "claudeDraft")),
        h("div", null, h("label", { class: "lbl", for: "claudeRead" }, `Reading files (“${AI()} decides”)`), modelSel("claudeRead", "claudeRead"))) : null,
      claudeModels ? h("div", { class: "set-row" }, h("div", null, h("label", { class: "lbl", for: "claudeEffort" }, "Thinking"), effort)) : null,
      ...autoCard,
      h("p", null, planNote),
      h("p", null, `Drafting a rule sends ${AI()} your description and the names of up to 80 files in that folder. “Help me target files” also sends the start of the files you pick. A rule that asks ${AI()} a question sends a waiting file's start, its archive listing, or a picture of an image or a PDF's first page, when you press Ask ${AI()}, or by itself for new files if you turned that on above.`),
      !S.sample ? h("p", null, h("b", null, `${AI()} isn't available in this window.`)) : null);
    // data
    // how files get read in this window, and a way to check again
    const rd = S.io && S.io.reading;
    const readBox = h("div", { class: "read-box" });
    const paintRead = () => {
      if (!app || !rd) { readBox.replaceChildren(h("p", null, "The demo reads its example files in the page.")); return; }
      const good = rd.procOk && rd.readOk;
      const folderFail = rd.probes.find((p) => !p.ok && /^Read a file in /.test(p.label));
      const sources = rd.spotlightOk ? "Download addresses come from Spotlight, and from the browsers' download lists." : "Download addresses come from the browsers' own download lists (below), since the file's own record can't be read here.";
      const copies = rd.peekOk
        ? ` Big files (over 128 MB), .7z, .rar and .tar are copied into ${dataName()} one at a time so the helpers can read the copy, which is deleted right after. Unpacking, and the picture of a PDF's first page that ${AI()} looks at, work the same way. A copy needs that much free disk space for a moment; files over 8 GB are skipped.`
        : rd.peekOk === false ? ` Reading a copy in ${dataName()} failed too, so .7z, .rar and very big files can't be looked into.` : " .7z, .rar and very big files can't be looked into.";
      const summary = good
        ? [h("span", { class: "ok-note" }, "✓ Helper programs can read your files"), ". Sorta reads the start of big files with head, gzip and bsdtar."]
        : [h("span", { class: "warn-note" }, rd.procOk ? "Helper programs run, but can't open files in your folders" : "Helper programs don't run in this window"),
           `. Sorta opens files itself instead. It reads a file whole, so big files are read one at a time, and what it finds is remembered so each file is read once.${rd.procOk ? copies : ""} ${sources}`];
      const fix = folderFail
        ? h("div", { class: "notes claude" },
            h("p", null, h("b", null, "Why: "), S.host
              ? "macOS hasn't let Sorta into this folder yet. Allow it under System Settings → Privacy & Security → Files and Folders, or give Sorta Full Disk Access."
              : "Claude starts helper programs on their own, so macOS checks the helper (head, bsdtar) rather than Sorta or Claude, and keeps it out of protected folders like Downloads and Desktop. Full Disk Access for Sorta or Claude doesn't change this, so you can turn those off again."))
        : null;
      readBox.replaceChildren(
        h("p", null, ...summary),
        h("ul", { class: "probes" }, ...rd.probes.map((p) => h("li", { class: p.ok ? "ok" : "bad" }, h("i", null, p.ok ? "✓" : "✗"), h("span", null, p.label, p.ok ? "" : h("small", null, p.detail))))),
        fix,
        h("p", { class: "sub-note" }, `This session: ${rd.viaProc} read${rd.viaProc === 1 ? "" : "s"} with helpers, ${rd.direct} opened directly (${rd.big || 0} big), ${rd.peeked || 0} read from a copy, ${rd.cached || 0} answered from memory${readIssues.count ? `, ${readIssues.count} failed (last: ${readIssues.last})` : ""}.`));
    };
    paintRead();
    // where “Downloaded from” finds addresses
    const srcBox = h("div", { class: "src-box" });
    if (app && S.io.downloadListsInfo) {
      S.io.downloadListsInfo().then((lists) => {
        const used = lists.filter((l) => l.count), blocked = lists.filter((l) => l.err);
        srcBox.replaceChildren(
          h("p", null, h("b", null, "“Downloaded from” "),
            used.length ? `reads the download lists of ${used.map((l) => `${l.label} (${l.count.toLocaleString()})`).join(", ")}. Only the list of downloads is read, on this Mac.` : "found no browser download lists on this Mac."),
          ...blocked.map((l) => h("p", { class: "sub-note" }, `${l.label}: ${/EPERM|not permitted/i.test(l.err) ? `macOS keeps its list closed. Full Disk Access for ${S.host ? "Sorta" : "Claude"} opens it.` : l.err}`)));
      }).catch(() => {});
    }
    const recheck = h("button", { class: "btn small", type: "button", disabled: !app }, "Check again");
    recheck.addEventListener("click", async () => {
      recheck.classList.add("busy");
      try { await S.io.checkProcesses(watchedFolders()); } finally { recheck.classList.remove("busy"); paintRead(); }
    });
    const reading = h("div", { class: "set-card", id: "readingCard" }, h("h2", null, "File reading"), readBox, srcBox, h("div", { class: "set-line" }, h("span"), recheck));
    const data = h("div", { class: "set-card" },
      h("h2", null, "Your rules and history"),
      h("p", null, app ? `Saved in ${dataName()}/state.json on this computer.` : "The demo keeps nothing after you close it."),
      app ? h("div", { class: "set-line" },
        h("button", { class: "btn small", type: "button", onclick: () => S.io.reveal(Store.path()).catch((e) => toast(e.message, { err: true })) }, svg(ICON.folder), "Show in Finder"),
        h("button", { class: "btn small", type: "button", onclick: () => S.desktop.permissions.manage().catch(() => toast("Open Permissions from Sorta's app menu.")) }, "Permissions…")) : null);
    const memCard = h("div", { class: "set-card" }, h("h2", null, "Subfolders Sorta made"));
    const paintMem = () => {
      const keys = Object.keys(S.subfolders).filter((k) => memShown(k).length).sort();
      memCard.replaceChildren(h("h2", null, "Subfolders Sorta made"),
        h("p", null, `Rules where ${AI()} picks the subfolder share these by folder name: a new rule that sorts into docs/{category}, in any watched folder, already knows the subfolders of docs, including folders you made yourself (dashed). Forgetting one doesn't touch the folder on disk.`),
        keys.length ? h("div", { class: "mem-list" }, ...keys.map((k) => h("div", { class: "mem-group" }, h("b", null, memLabel(k)),
          h("div", { class: "mem-chips" }, ...memShown(k).map((x) => h("span", { class: "mem-chip" + (x.disk ? " disk" : ""), title: (x.hint || "") + (x.disk ? (x.hint ? "\n" : "") + "Found on disk" : "") }, x.name,
            x.n ? h("small", null, String(x.n)) : null,
            h("button", { type: "button", "aria-label": `Forget ${x.name} in ${memLabel(k)}`, title: "Forget it (the folder on disk stays)", onclick: () => { memForget(k, x.name); paintMem(); } }, "×")))))))
          : h("p", { class: "sub-note" }, "None yet."));
    };
    paintMem();
    box.replaceChildren(...(S.host ? [updatesCard()] : []), dict, watch, ...(S.host ? [aiProviderCard()] : []), claudeCard, memCard, reading, data);
  }

  // ------------------------------------------------------------------ editor drawer
  const DEFAULT_LEAF = {
    ext: () => ({ type: "ext", values: [] }),
    kind: () => ({ type: "kind", values: ["image"] }),
    name: () => ({ type: "name", op: "contains", value: "" }),
    size: () => ({ type: "size", op: "gt", mb: 100 }),
    age: () => ({ type: "age", op: "gt", days: 30 }),
    source: () => ({ type: "source", values: [] }),
    text: () => ({ type: "text", op: "contains", values: [] }),
    xml: () => ({ type: "xml", root: [], ns: [] }),
    columns: () => ({ type: "columns", columns: [], min: 0 }),
    archive: () => ({ type: "archive", ext: [], name: "" }),
    dupe: () => ({ type: "dupe" }),
    ai: () => ({ type: "ai", question: "" }),
  };
  const typeOptions = () => [
    ["Name & type", [["ext", "Extension"], ["kind", "File kind"], ["name", "Name"], ["size", "Size"], ["age", "Age"], ["dupe", "Exact copy"]]],
    ["Where it came from", [["source", "Downloaded from"]]],
    ["Reads contents", [["xml", "XML structure"], ["columns", "Table columns"], ["text", "Text inside"], ["archive", "Inside an archive"]]],
    [`${AI()}`, [["ai", `${AI()} decides`]]],
  ];
  const ED = { open: false, rule: null, orig: null, isNew: false, notes: "", unsure: "", dropped: [], dry: null, dryToken: 0, showAll: false, expanded: new Set(), focusTok: null, pending: false };

  function openEditor(rule, o = {}) {
    ED.orig = o.isNew ? null : rule;
    ED.rule = clone(rule);
    ED.isNew = !!o.isNew;
    ED.notes = o.notes || ""; ED.unsure = o.unsure || ""; ED.dropped = o.dropped || [];
    ED.dry = null; ED.showAll = false; ED.expanded = new Set(); ED.pending = false;
    ED.pop = !!o.pop;
    showDrawer();
    renderEditor();
    runDry();
  }
  function openPending(text) {
    ED.pending = true; ED.rule = null;
    showDrawer();
    const d = $("#drawer");
    d.replaceChildren(
      h("div", { class: "dr-head" }, h("input", { value: "Drafting…", disabled: true, "aria-label": "Rule name" })),
      h("div", { class: "dr-body" },
        h("div", { class: "dr-sec" }, h("h3", null, "What you asked"), h("div", { class: "readout" }, h("p", { class: "sentence" }, text))),
        h("div", { class: "dr-sec" }, h("h3", null, `${AI()} is writing the rule`), h("div", { class: "readout skel" }, h("span"), h("span"), h("span"))),
        h("div", { class: "dr-sec" }, h("h3", null, "Dry run"), h("div", { class: "readout skel" }, h("span"), h("span")))));
  }
  function showDrawer() {
    const d = $("#drawer"), sc = $("#scrim");
    if (!ED.open) {
      ED.open = true;
      sc.hidden = false; d.setAttribute("aria-hidden", "false");
      requestAnimationFrame(() => { sc.classList.add("on"); d.classList.add("open"); });
    }
  }
  function closeEditor() {
    if (!ED.open) return;
    ED.open = false; ED.dryToken++;
    const d = $("#drawer"), sc = $("#scrim");
    d.classList.remove("open"); sc.classList.remove("on"); d.setAttribute("aria-hidden", "true");
    setTimeout(() => { if (!ED.open) { sc.hidden = true; d.replaceChildren(); } }, 450);
  }

  function edNormalized() { return E.normalizeRule(clone(ED.rule), { folder: ED.rule.folder }); }
  const scheduleDry = debounce(() => runDry(), 450);
  function changed(structural) {
    if (structural) renderConds();
    renderReadout();
    renderFoot();
    scheduleDry();
  }

  function renderEditor() {
    const d = $("#drawer");
    const r = ED.rule;
    const name = h("input", { id: "edName", value: r.name, "aria-label": "Rule name", maxlength: 60 });
    name.addEventListener("input", () => { r.name = name.value; });
    const close = h("button", { class: "btn ghost icon", type: "button", "aria-label": "Close", onclick: closeEditor }, svg(ICON.x));
    const head = h("div", { class: "dr-head" }, name, close);
    const sum = h("input", { id: "edSum", class: "dr-sum", value: r.summary || "", maxlength: 100, "aria-label": "One-line summary",
      placeholder: S.sample ? `One-line summary for the rules list (${AI()} writes it if you leave this empty)` : "One-line summary for the rules list" });
    sum.addEventListener("input", () => {
      const v = sum.value.trim();
      if (v) { r.summary = v; r.summaryManual = true; } else { delete r.summary; delete r.summaryManual; delete r.summaryKey; }
    });

    const folderSel = h("select", { class: "field", id: "edFolder", "aria-label": "Watched folder" }, ...folderOptions(r.folder));
    folderSel.addEventListener("change", () => { r.folder = folderSel.value; const pre = $("#edToPrefix"); if (pre) pre.textContent = folderName(r.folder) + "/"; changed(); });
    const sw = h("button", { class: "switch", type: "button", role: "switch", "aria-checked": String(!!r.on), "aria-label": "Rule on" });
    sw.addEventListener("click", () => { r.on = !r.on; sw.setAttribute("aria-checked", String(r.on)); renderFoot(); renderDry(); });
    const whereRow = h("div", { class: "where-row" }, h("span", null, "Watches"), folderSel, h("span", { class: "spacer", style: "flex:1" }), h("span", null, "On"), sw);
    const scopeHint = h("p", { class: "hint" });
    const segNew = h("button", { type: "button" }, "New files only");
    const segAll = h("button", { type: "button" }, "New and existing files");
    const paintScope = () => {
      segNew.setAttribute("aria-pressed", String(r.scope !== "all"));
      segAll.setAttribute("aria-pressed", String(r.scope === "all"));
      scopeHint.textContent = r.scope === "all"
        ? `Files already in ${folderName(r.folder)} are sorted too, as soon as the rule is on. Files you put back with Undo stay where they are.`
        : `Only files that arrive after the rule is on. Files already in ${folderName(r.folder)} stay unless you move them with the button below.`;
    };
    segNew.addEventListener("click", () => { r.scope = "new"; paintScope(); changed(); });
    segAll.addEventListener("click", () => { r.scope = "all"; paintScope(); changed(); });
    const scopeRow = h("div", { class: "scope-row" }, h("span", null, "Sorts"), h("div", { class: "seg", role: "group", "aria-label": "Which files the rule sorts" }, segNew, segAll), scopeHint);
    paintScope();
    folderSel.addEventListener("change", paintScope);

    const readout = h("div", { class: "dr-sec" }, h("h3", null, "Reads as"), h("div", { class: "readout", id: "edReadout" }));
    const notes = h("div", { id: "edNotes" });
    const conds = h("div", { class: "dr-sec" }, h("h3", null, "When", h("span", { class: "r" }, "all of these are true")), h("div", { class: "cond-list", id: "edConds" }));
    const then = thenEl();
    const refine = S.sample ? refineEl() : null;
    const dry = h("div", { class: "dr-sec" }, h("h3", null, "Dry run", h("span", { class: "r", id: "edDryWhere" }, "")), h("div", { id: "edDry" }, h("div", { class: "readout skel" }, h("span"), h("span"))));
    const body = h("div", { class: "dr-body" }, whereRow, scopeRow, readout, notes, conds, then, refine, dry, testZone());
    const foot = h("div", { class: "dr-foot", id: "edFoot" });
    d.replaceChildren(head, h("div", { class: "dr-sum-row" }, sum), body, foot);
    renderReadout(); renderNotes(); renderConds(); renderThen(); renderFoot();
    ED.pop = false;
    if (ED.isNew && !r.name) name.focus();
  }

  function renderReadout() {
    const box = $("#edReadout"); if (!box) return;
    const { rule, dropped, error } = edNormalized();
    const todo = [...dropped, error].filter(Boolean);
    const ageNew = E.hasLeaf(rule, "age") && rule.scope !== "all";
    box.replaceChildren(sentenceEl(rule, { withAction: true, detail: true, pop: ED.pop }),
      todo.length ? h("p", { class: "composer-note err", style: "margin-top:6px" }, "Not finished: " + todo.join("; ").replace(/\.;/g, ";")) : "",
      ageNew ? h("p", { class: "composer-note", style: "margin-top:6px;color:var(--amber)" }, "Heads-up: this rule checks age but only sorts new files, and a new file is never old. Switch “Sorts” to “New and existing files”.") : "");
  }
  function renderNotes() {
    const box = $("#edNotes"); if (!box) return;
    const parts = [];
    if (ED.notes || ED.unsure) parts.push(h("div", { class: "notes claude" }, ED.notes ? h("p", null, h("b", null, `${AI()}: `), ED.notes) : null, ED.unsure ? h("p", null, h("b", null, "Question: "), ED.unsure) : null));
    if (ED.dropped.length) parts.push(h("div", { class: "notes" }, h("p", null, h("b", null, "Left out because Sorta can't use it: "), ED.dropped.join("; ") + ". Check the rule and the dry run.")));
    box.replaceChildren(...parts);
    box.hidden = !parts.length;
  }

  function listInput(arr, placeholder, onSet, mono = true) {
    const inp = h("input", { class: "field" + (mono ? " mono" : ""), value: arr.join(", "), placeholder });
    inp.addEventListener("input", () => { onSet(inp.value.split(/\s*,\s*/).map((s) => s.trim()).filter(Boolean)); changed(); });
    return inp;
  }
  function textInput(val, placeholder, onSet, mono = false) {
    const inp = h("input", { class: "field" + (mono ? " mono" : ""), value: val || "", placeholder });
    inp.addEventListener("input", () => { onSet(inp.value); changed(); });
    return inp;
  }
  function selectInput(val, opts, onSet, cls = "narrow") {
    const s = h("select", { class: "field " + cls }, ...opts.map(([v, t]) => h("option", { value: v, selected: v === val }, t)));
    s.addEventListener("change", () => { onSet(s.value); changed(); });
    return s;
  }

  function leafFields(n) {
    switch (n.type) {
      case "ext": return [listInput(n.values || [], "xml, csv, tsv", (v) => { n.values = v.map((x) => x.replace(/^\*?\.+/, "").toLowerCase()); })];
      case "kind": {
        const wrap = h("div", { class: "kinds" });
        for (const k of Object.keys(E.KINDS)) {
          const cb = h("input", { type: "checkbox", checked: (n.values || []).includes(k) });
          cb.addEventListener("change", () => { n.values = Object.keys(E.KINDS).filter((x) => x === k ? cb.checked : (n.values || []).includes(x)); changed(); });
          wrap.append(h("label", { title: E.KINDS[k].join(", ") }, cb, k));
        }
        return [wrap];
      }
      case "name": return [
        selectInput(n.op || "contains", [["contains", "contains"], ["starts", "starts with"], ["ends", "ends with"], ["glob", "matches (* ?)"], ["regex", "matches pattern"]], (v) => { n.op = v; }),
        textInput(n.value, n.op === "regex" ? "^IMG_\\d+" : "Screenshot", (v) => { n.value = v; }, n.op === "regex" || n.op === "glob")];
      case "size": {
        const num = h("input", { class: "field narrow mono", type: "number", min: "0", step: "any", value: n.mb ?? "", style: "width:96px", "aria-label": "Megabytes" });
        num.addEventListener("input", () => { n.mb = Number(num.value); changed(); });
        return [selectInput(n.op || "gt", [["gt", "larger than"], ["lt", "smaller than"]], (v) => { n.op = v; }), num, h("span", { class: "narrow", style: "align-self:center;color:var(--ink-3)" }, "MB")];
      }
      case "age": {
        const num = h("input", { class: "field narrow mono", type: "number", min: "0", step: "any", value: n.days ?? "", style: "width:96px", "aria-label": "Days" });
        num.addEventListener("input", () => { n.days = Number(num.value); changed(); });
        return [selectInput(n.op || "gt", [["gt", "older than"], ["lt", "newer than"]], (v) => { n.op = v; }), num, h("span", { class: "narrow", style: "align-self:center;color:var(--ink-3)" }, "days"),
          h("p", { class: "hint" }, "Counts from when the file landed in the folder. Pair it with “New and existing files”, since a new file is never old.")];
      }
      case "source": return [
        listInput(n.values || [], "merchants.google.com, envato.com", (v) => { n.values = v.map((x) => x.toLowerCase()); }),
        h("p", { class: "hint" }, "Matches part of the web address a file was downloaded from, its page or the site that linked to it (mail.google.com catches Gmail attachments). Sorta reads it from the file or from the download lists of Chrome, Edge, Brave, Arc, Yandex, Opera, Vivaldi and Safari, only on this Mac. Files you made yourself, or got from Telegram, Slack and the like, have none.")];
      case "text": return [
        selectInput(n.op || "contains", [["contains", "contains"], ["regex", "matches pattern"]], (v) => { n.op = v; }),
        listInput(n.values || [], "<yml_catalog, <offers>", (v) => { n.values = v; }),
        h("p", { class: "hint" }, "Looks at the first 256 KB. Separate alternatives with commas.")];
      case "xml": return [
        listInput(n.root || [], "Root element, e.g. yml_catalog", (v) => { n.root = v; }),
        listInput(n.ns || [], "Namespace, e.g. http://base.google.com/ns/1.0", (v) => { n.ns = v; }),
        h("p", { class: "hint" }, "Matches when the root is one of these and one of the namespaces is declared. Leave one empty to skip it.")];
      case "columns": {
        const min = h("input", { class: "field narrow mono", type: "number", min: "0", value: n.min || "", placeholder: "all", style: "width:80px", "aria-label": "At least how many columns" });
        min.addEventListener("input", () => { n.min = Number(min.value) || 0; changed(); });
        return [listInput(n.columns || [], "id, title, price, link", (v) => { n.columns = v.map((x) => x.toLowerCase()); }), h("span", { class: "narrow", style: "align-self:center;color:var(--ink-3);font-size:12px" }, "at least"), min,
          h("p", { class: "hint" }, "Reads the first line of a CSV or TSV. Leave the number empty to need every column.")];
      }
      case "archive": return [
        listInput(n.ext || [], "Has a file ending in: aep, aepx", (v) => { n.ext = v.map((x) => x.replace(/^\*?\.+/, "").toLowerCase()); }),
        textInput(n.name, "…or a path containing", (v) => { n.name = v; }),
        h("p", { class: "hint" }, "Lists what's inside .zip, .7z, .rar and .tar archives without unpacking them.")];
      case "dupe": return [h("p", { class: "hint", style: "margin:0" }, "The folder already has a file with exactly the same contents that arrived earlier, like report (1).pdf next to report.pdf. Sorta compares sizes first, then the bytes (SHA-256), so different files with the same name never count. The earlier file is never touched. Files over 256 MB are never called copies.")];
      case "ai": {
        const ta = h("textarea", { class: "field", rows: 2, placeholder: "Is this an invoice or a receipt?" }, n.question || "");
        ta.value = n.question || "";
        ta.addEventListener("input", () => { n.question = ta.value; changed(); });
        return [ta, h("p", { class: "hint" }, `Files that pass the other checks wait in “Waiting for ${AI()}” until ${AI()} checks them: when you press Ask ${AI()}, or by itself for new files if that's on in Settings → ${AI()}.`)];
      }
    }
    return [];
  }

  function leafEl(n, arr, idx, depth) {
    const type = h("select", { class: "field", "aria-label": "Condition type" },
      ...typeOptions().map(([g, opts]) => h("optgroup", { label: g }, ...opts.map(([v, t]) => h("option", { value: v, selected: v === n.type }, t)))));
    type.addEventListener("change", () => { const label = n.label; arr[idx] = DEFAULT_LEAF[type.value](); if (label) arr[idx].label = label; changed(true); });
    const not = h("button", { class: "not-btn", type: "button", "aria-pressed": String(!!n.not), title: "Flip this condition" }, n.not ? "is not" : "is");
    not.addEventListener("click", () => { n.not = !n.not; if (!n.not) delete n.not; not.setAttribute("aria-pressed", String(!!n.not)); not.textContent = n.not ? "is not" : "is"; changed(); });
    const rm = h("button", { class: "btn ghost icon", type: "button", "aria-label": "Remove condition", onclick: () => { arr.splice(idx, 1); changed(true); } }, svg(ICON.x));
    const fields = h("div", { class: "fields" }, ...leafFields(n));
    if (depth > 0) fields.append(textInput(n.label, "Label (optional), e.g. Yandex Market YML", (v) => { n.label = v; if (!v) delete n.label; }));
    return h("div", { class: "cond " + costClass(n) }, type, fields, h("div", { class: "side" }, not, rm));
  }

  function groupEl(n, arr, idx, depth) {
    const mode = h("select", { class: "field", "aria-label": "Group type" }, h("option", { value: "any", selected: n.type === "any" }, "One of these is true"), h("option", { value: "all", selected: n.type === "all" }, "All of these are true"));
    mode.addEventListener("change", () => { n.type = mode.value; changed(); });
    const label = textInput(n.label, "Label, e.g. Known feed format", (v) => { n.label = v; if (!v) delete n.label; });
    const rm = h("button", { class: "btn ghost icon", type: "button", "aria-label": "Remove group", onclick: () => { arr.splice(idx, 1); changed(true); } }, svg(ICON.x));
    const list = h("div", { class: "cond-list" }, ...n.items.map((c, i) => nodeEl(c, n.items, i, depth + 1)));
    const adds = h("div", { class: "add-row" },
      h("button", { class: "btn small", type: "button", onclick: () => { n.items.push(DEFAULT_LEAF.ext()); changed(true); } }, "+ Condition"),
      depth < 1 ? h("button", { class: "btn small ghost", type: "button", onclick: () => { n.items.push({ type: "all", items: [DEFAULT_LEAF.ext()] }); changed(true); } }, "+ All-of group") : null);
    return h("div", { class: "group" }, h("div", { class: "group-head" }, mode, label, rm), list, adds);
  }
  function nodeEl(n, arr, idx, depth) { return n.items ? groupEl(n, arr, idx, depth) : leafEl(n, arr, idx, depth); }

  function renderConds() {
    const box = $("#edConds"); if (!box) return;
    const r = ED.rule;
    box.replaceChildren(...r.when.map((n, i) => nodeEl(n, r.when, i, 0)),
      h("div", { class: "add-row" },
        h("button", { class: "btn small", type: "button", onclick: () => { r.when.push(DEFAULT_LEAF.ext()); changed(true); } }, "+ Condition"),
        h("button", { class: "btn small ghost", type: "button", onclick: () => { r.when.push({ type: "any", items: [DEFAULT_LEAF.xml(), DEFAULT_LEAF.columns()] }); changed(true); } }, "+ “One of” group")));
  }

  function thenEl() { return h("div", { class: "dr-sec", id: "edThen" }); }
  function check(id, label, checked, onSet, hint) {
    const cb = h("input", { type: "checkbox", id, checked: !!checked });
    cb.addEventListener("change", () => onSet(cb.checked));
    return h("div", { class: "check" }, cb, h("label", { for: id }, label, hint ? h("small", null, hint) : null));
  }
  function renderThen() {
    const box = $("#edThen"); if (!box) return;
    const r = ED.rule, a = r.action;
    a.fields = a.fields || [];
    const op = h("select", { class: "field", id: "edOp" },
      h("option", { value: "move", selected: a.op === "move" }, "Move it"),
      h("option", { value: "copy", selected: a.op === "copy" }, "Copy it"),
      h("option", { value: "trash", selected: a.op === "trash" }, "Move it to the Trash"));
    op.addEventListener("change", () => { a.op = op.value; renderThen(); changed(); });
    const grid = h("div", { class: "then" }, h("label", { class: "lbl", for: "edOp" }, "Action"), op);
    if (a.op === "trash") {
      grid.append(h("span"), h("p", { class: "hint", style: "margin:0" }, "Files go to the Trash, where you can still get them back. Undo works while they're there."));
      box.replaceChildren(h("h3", null, "Then"), grid);
      return;
    }
    const to = h("input", { class: "field mono", id: "edTo", value: a.to, placeholder: "feeds" });
    to.addEventListener("input", () => { a.to = to.value; changed(); });
    to.addEventListener("change", () => { if (a.classify) memScanRule({ folder: r.folder, action: a }).then(() => renderThen()); });
    to.addEventListener("focus", () => { ED.focusTok = to; });
    const rename = h("input", { class: "field mono", id: "edRename", value: a.rename || "", placeholder: "Keep the original name" });
    rename.addEventListener("input", () => { a.rename = rename.value; changed(); });
    rename.addEventListener("focus", () => { ED.focusTok = rename; });
    const toks = ["{title}", "{name}", "{date}", "{year}", "{month}", "{day}", "{source}", ...(a.classify ? ["{category}"] : []), ...a.fields.filter((f) => f.name).map((f) => "{" + f.name + "}")];
    const tokens = h("div", { class: "tokens" }, ...toks.map((t) => h("button", { type: "button", title: t === "{source}" ? "The site it was downloaded from" : t === "{category}" ? `The subfolder ${AI()} picks` : t === "{title}" ? `A clear name ${AI()} gives the file` : "", onmousedown: (e) => e.preventDefault(), onclick: () => {
      const f = ED.focusTok || rename;
      const s = f.selectionStart ?? f.value.length;
      f.value = f.value.slice(0, s) + t + f.value.slice(f.selectionEnd ?? s);
      f.dispatchEvent(new Event("input")); f.focus(); f.setSelectionRange(s + t.length, s + t.length);
    } }, t)));
    const conflict = h("select", { class: "field", id: "edConflict" },
      h("option", { value: "keep", selected: a.onConflict !== "replace" && a.onConflict !== "skip" }, "Keep both (add a number)"),
      h("option", { value: "replace", selected: a.onConflict === "replace" }, "Replace the older file (it goes to the Trash)"),
      h("option", { value: "skip", selected: a.onConflict === "skip" }, "Leave the new file where it is"));
    conflict.addEventListener("change", () => { a.onConflict = conflict.value; changed(); });
    // values read from the file
    const fieldRows = a.fields.map((f, i) => {
      const nm = h("input", { class: "field mono", value: f.name || "", placeholder: "shop", "aria-label": "Value name", style: "max-width:110px" });
      nm.addEventListener("input", () => { f.name = nm.value.trim().toLowerCase(); changed(); });
      nm.addEventListener("change", () => renderThen());
      const from = h("select", { class: "field narrow", "aria-label": "Read from" }, h("option", { value: "name", selected: f.from !== "text" }, "from the name"), h("option", { value: "text", selected: f.from === "text" }, "from the text"));
      from.addEventListener("change", () => { f.from = from.value; changed(); });
      const pat = h("input", { class: "field mono", value: f.pattern || "", placeholder: f.from === "text" ? "<name>([^<]+)</name>" : "^([A-Za-z]+)_", "aria-label": "Pattern" });
      pat.addEventListener("input", () => { f.pattern = pat.value; changed(); });
      const rm = h("button", { class: "btn ghost icon", type: "button", "aria-label": "Remove value", onclick: () => { a.fields.splice(i, 1); renderThen(); changed(); } }, svg(ICON.x));
      return h("div", { class: "field-row" }, nm, from, pat, rm);
    });
    const addField = h("button", { class: "btn small ghost", type: "button", onclick: () => { a.fields.push({ name: "", from: "name", pattern: "" }); renderThen(); } }, "+ Value from the file");
    // Claude picks a subfolder for each file
    const cl = a.classify;
    const setClassify = (v) => {
      if (v) {
        a.classify = ED.lastClassify || { categories: [], other: "other", grow: false };
        if (!/\{category\}/.test(a.to || "")) a.to = (a.to || "").trim() ? a.to.trim().replace(/\/+$/, "") + "/{category}" : "{category}";
      } else {
        ED.lastClassify = a.classify; a.classify = null;
        a.to = (a.to || "").replace(/\/?\{category\}/g, "");
      }
      renderThen(); changed();
    };
    let catBox = null;
    if (cl) {
      const named = cl.categories.filter((c) => (c.name || "").trim()).length;
      const rows = cl.categories.map((c, i) => {
        const nm = h("input", { class: "field mono", value: c.name || "", placeholder: i ? "receipts" : "invoices", "aria-label": "Subfolder name", style: "max-width:170px" });
        nm.addEventListener("input", () => { c.name = nm.value; changed(); });
        nm.addEventListener("change", () => renderThen());
        const hint = h("input", { class: "field", value: c.hint || "", placeholder: `What goes here (optional, helps ${AI()})`, "aria-label": `What goes in ${c.name || "this subfolder"}` });
        hint.addEventListener("input", () => { c.hint = hint.value; changed(); });
        const drop = h("button", { class: "btn ghost icon", type: "button", "aria-label": `Remove ${c.name || "subfolder"}`, onclick: () => { cl.categories.splice(i, 1); renderThen(); changed(); } }, svg(ICON.x));
        return h("div", { class: "field-row" }, nm, hint, drop);
      });
      const add = h("button", { class: "btn small ghost", type: "button", onclick: () => {
        cl.categories.push({ name: "", hint: "" }); renderThen();
        const ins = $$("#edThen .cat-list .field-row input.mono"); if (ins.length > 1) ins[ins.length - 2].focus();
      } }, "+ Subfolder");
      const other = h("input", { class: "field mono", value: cl.other || "other", "aria-label": "Subfolder for files that fit none", style: "max-width:170px" });
      other.addEventListener("input", () => { cl.other = other.value; changed(); });
      const mk = memKey({ action: a });
      const mem = memShown(mk).filter((x) => !cl.categories.some((y) => E.catNorm(y.name) === E.catNorm(x.name)));
      const memBox = mem.length ? h("div", { class: "mem-box" },
        h("span", { class: "mem-head" }, `Sorta already knows ${plural(mem.length, "subfolder")} of ${memLabel(mk)}, and ${AI()} uses them too:`),
        h("div", { class: "mem-chips" }, ...mem.map((x) => h("span", { class: "mem-chip" + (x.disk ? " disk" : ""), title: (x.hint || "") + (x.disk ? (x.hint ? "\n" : "") + "Found on disk" : "") }, x.name,
          x.n ? h("small", null, String(x.n)) : null,
          h("button", { type: "button", "aria-label": `Forget ${x.name}`, title: "Forget it (the folder on disk stays)", onclick: () => { memForget(mk, x.name); renderThen(); } }, "×"))))) : null;
      catBox = h("div", { class: "fields-list cat-list" },
        memBox,
        ...rows, add,
        h("div", { class: "field-row other-row" }, h("span", null, "If none fits"), other),
        named || mem.length ? check("edGrow", `${AI()} may add a new subfolder when none fits`, cl.grow, (v) => { cl.grow = v; changed(); }, "Sorta remembers new ones with what goes in them, so similar files keep landing together, in any rule that sorts into the same folder.") : null,
        h("p", { class: "hint" }, named || mem.length
          ? "{category} in “Into” marks where the subfolder goes, so docs/{category}/{year} works too."
          : `With none listed, ${AI()} names them itself, and Sorta remembers them for every rule that sorts into the same folder. {category} in “Into” marks where they go.`));
    }
    grid.append(...[
      h("label", { class: "lbl", for: "edTo" }, "Into"), h("div", { class: "prefixed" }, h("span", { id: "edToPrefix" }, folderName(r.folder) + "/"), to),
      h("span"), check("edMkdir", "Create the folder if it doesn't exist", a.mkdir !== false, (v) => { a.mkdir = v; changed(); }, "Off: files wait in place until you create it."),
      h("span"), check("edClassify", `${AI()} sorts them into subfolders`, !!cl, setClassify, `${AI()} reads each file and picks the subfolder that fits. Files wait in “Waiting for ${AI()}” until you press Ask.`),
      cl ? h("label", { class: "lbl" }, "Subfolders") : null, catBox,
      h("label", { class: "lbl", for: "edRename" }, "Rename to"), rename,
      tokens,
      h("span"), check("edTitle", `${AI()} gives it a clear name`, /\{title\}/.test(a.rename || ""), (v) => {
        if (v) a.rename = (a.rename || "").trim() ? (/\{title\}/.test(a.rename) ? a.rename : a.rename.trim() + " {title}") : "{title}";
        else a.rename = (a.rename || "").replace(/\s*\{title\}\s*/g, " ").trim();
        renderThen(); changed();
      }, `Like “2025-03 Invoice Acme Corp” instead of scan_0034.pdf, in the language of the document. {title} in “Rename to” marks where it goes. The file waits for ${AI()} like any “${AI()} decides” check.`),
      h("label", { class: "lbl" }, "Values"), h("div", { class: "fields-list" }, ...fieldRows, addField,
        h("p", { class: "hint" }, "Read part of the name or the text with a pattern, then use it as a token, like {shop}. The part in ( ) is used.")),
      h("label", { class: "lbl", for: "edConflict" }, "If the name is taken"), conflict,
      h("span"), check("edUnzip", "Unpack archives into a folder next to them", a.unzip, (v) => { a.unzip = v; if (!v) a.trashArchive = false; renderThen(); changed(); }, ".zip, .7z, .rar and .tar"),
      a.unzip ? h("span") : null, a.unzip ? check("edTrashArchive", "Then move the archive to the Trash", a.trashArchive, (v) => { a.trashArchive = v; changed(); }) : null,
    ].filter(Boolean));
    box.replaceChildren(h("h3", null, "Then"), grid);
  }

  function refineEl() {
    const inp = h("input", { class: "field", id: "edRefine", placeholder: `Ask ${AI()} to change it, e.g. “also catch .gz feeds” or “put them in feeds/{year}”` });
    const btn = h("button", { class: "btn", type: "button" }, svg(ICON.spark), "Change");
    const go = async () => {
      const text = inp.value.trim(); if (!text) { inp.focus(); return; }
      btn.classList.add("busy");
      try {
        const res = await draftRule(text, ED.rule.folder, E.normalizeRule(clone(ED.rule)).rule);
        if (!ED.open) return;
        ED.rule = clone(res.rule); ED.notes = res.notes; ED.unsure = res.unsure; ED.dropped = res.dropped; ED.pop = true;
        inp.value = "";
        renderEditor(); runDry();
      } catch (e) { toast(claudeError(e), { err: true }); }
      finally { btn.classList.remove("busy"); }
    };
    btn.addEventListener("click", go);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
    return h("div", { class: "dr-sec" }, h("h3", null, `Change with ${AI()}`), h("div", { class: "refine" }, inp, btn));
  }

  function renderFoot() {
    const f = $("#edFoot"); if (!f) return;
    const r = ED.rule;
    const { error } = edNormalized();
    const parts = [];
    if (!ED.isNew) {
      const del = h("button", { class: "btn danger", type: "button" }, "Delete");
      let armed = false;
      del.addEventListener("click", () => {
        if (!armed) { armed = true; del.textContent = "Click again to delete"; setTimeout(() => { armed = false; del.textContent = "Delete"; }, 3000); return; }
        S.rules = S.rules.filter((x) => x.id !== ED.orig.id);
        S.waiting = S.waiting.filter((w) => w.ruleId !== ED.orig.id);
        save(); closeEditor(); renderAll(); updateTray(); toast(`Deleted ${ED.orig.name}`);
      });
      parts.push(del);
    }
    parts.push(h("span", { class: "spacer" }));
    if (error) parts.push(h("span", { class: "flag err", title: error }, "Needs a fix"));
    const n = ED.dry ? ED.dry.match.length : 0;
    if (n && !(r.scope === "all" && (r.on || ED.isNew))) {
      const now = h("button", { class: "btn", type: "button", disabled: !!error }, `${r.action.op === "copy" ? "Copy" : "Move"} ${n} file${n > 1 ? "s" : ""} now`);
      now.addEventListener("click", () => sortExisting(now));
      parts.push(now);
    }
    parts.push(h("button", { class: "btn ghost", type: "button", onclick: closeEditor }, "Cancel"));
    if (ED.isNew) {
      parts.push(h("button", { class: "btn", type: "button", disabled: !!error, onclick: () => saveEditor(false) }, "Save, keep off"));
      parts.push(h("button", { class: "btn primary", type: "button", disabled: !!error, onclick: () => saveEditor(true) }, "Turn on"));
    } else {
      parts.push(h("button", { class: "btn primary", type: "button", disabled: !!error, onclick: () => saveEditor(r.on) }, "Save"));
    }
    f.replaceChildren(...parts);
  }

  function saveEditor(on, opts = {}) {
    const { rule, error } = edNormalized();
    if (error) { toast(error, { err: true }); return null; }
    scheduleSummaries();
    rule.on = !!on;
    if (ED.orig) {
      const i = S.rules.findIndex((x) => x.id === ED.orig.id);
      rule.sorted = ED.orig.sorted;
      if (i >= 0) S.rules[i] = rule; else S.rules.push(rule);
    } else {
      S.rules.push(rule);
      $("#prompt").value = ""; autosize($("#prompt"));
    }
    if (!S.settings.watched.includes(rule.folder)) S.settings.watched.push(rule.folder);
    memSeed(rule);
    if (!rule.on) pruneWaiting();
    memScanRule(rule).then((n) => { if (n) save(); });
    save(); closeEditor(); renderAll(); updateTray();
    requestAnimationFrame(() => {
      const card = $(`.rule[data-id="${CSS.escape(rule.id)}"]`);
      if (card) { card.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" }); if (!reduceMotion) card.animate([{ boxShadow: "0 0 0 4px var(--accent-soft)", borderColor: "var(--accent)" }, { boxShadow: "none" }], { duration: 1400, easing: "ease-out" }); }
    });
    if (!opts.silent) toast(on ? `${rule.name} is on` : `${rule.name} saved. It's off until you turn it on.`);
    if (on) { if (rule.scope === "all" && !opts.noSweep) requestSweep(rule.folder); else tick(); }
    return rule;
  }

  async function sortExisting(btn) {
    const matches = ED.dry ? ED.dry.match.slice().sort((a, b) => copyOrder(a.entry.name, b.entry.name)) : [];
    const rule = saveEditor(!!ED.rule.on, { silent: true, noSweep: true });
    if (!rule) return;
    btn && btn.classList.add("busy");
    let ok = 0, delay = 0;
    const batch = E.newId("b");
    for (const m of matches) {
      const F = factsFor(rule.folder, m.entry);
      const r = await perform(rule, F, { delay, batch, batchLabel: "Sorted from the dry run", quiet: ok >= 12, category: m.ev && m.ev.category, title: m.ev && m.ev.title });
      if (r.ok) { ok++; delay += 120; }
    }
    if (ok > 12) setTimeout(() => renderRack(), delay + 1200);
    save(); renderCounts();
    toast(`${rule.action.op === "copy" ? "Copied" : "Moved"} ${ok} of ${matches.length} file${matches.length > 1 ? "s" : ""}`, ok ? { action: "Activity", onAction: () => setView("activity") } : { err: true });
  }

  async function runDry() {
    const box = $("#edDry"); if (!box || !ED.rule) return;
    const token = ++ED.dryToken;
    const { rule, error } = edNormalized();
    $("#edDryWhere").textContent = "Files in " + rule.folder + " right now";
    if (!rule.when.length) { ED.dry = null; box.replaceChildren(h("div", { class: "readout" }, "Add a condition to see which files it would catch.")); renderFoot(); return; }
    const io = S.io;
    let entries;
    try { entries = (await io.list(rule.folder)).filter(isCandidate); }
    catch (e) { box.replaceChildren(h("div", { class: "notes err" }, h("p", null, `Can't open ${rule.folder}: ${e.message}`))); return; }
    const progress = h("p", { class: "dry-progress" }, `Checking ${entries.length} files…`);
    box.replaceChildren(h("div", { class: "readout skel" }, h("span"), h("span")), progress);
    const issues0 = readIssues.count;
    const gateName = nameGate(rule);
    let done = 0, lastPaint = 0;
    const tickProgress = () => {
      done++;
      if (Date.now() - lastPaint > 120) { lastPaint = Date.now(); progress.textContent = `Checked ${done} of ${entries.length} files…`; }
    };
    const capped = entries;
    const gate = IO.semaphore(6);
    const idx = ED.orig ? S.rules.findIndex((x) => x.id === ED.orig.id) : S.rules.length;
    const earlier = S.rules.filter((x, i) => x.on && x.folder === rule.folder && i < idx && (!ED.orig || x.id !== ED.orig.id));
    const dirExists = new Map();
    const rows = await Promise.all(capped.map((e) => gate(async () => {
      if (token !== ED.dryToken) return null;
      try {
      if (gateName) { // names first: most files stop here without being opened
        const g = await gateName(e.name);
        if (g.result === false) return { entry: { name: e.name, size: NaN, mtimeMs: 0 }, ev: g, status: "no", taken: null, dest: "", newDir: "" };
      }
      let st; try { st = await io.stat(E.joinPath(io.expand(rule.folder), e.name)); } catch { return null; }
      if (!st.isFile) return null;
      const entry = entryOf(e.name, st);
      const F = factsFor(rule.folder, entry);
      const ev = await E.evaluate(rule, F, S.ai[fileKey(rule.folder, entry)]);
      let status = ev.result === true ? "match" : ev.result === null ? "wait" : "no", taken = null, dest = "", newDir = "";
      if (status !== "no") {
        // an earlier rule that fits, or that waits for Claude, gets the file first
        for (const er of earlier) { const x = await E.evaluate(er, F, S.ai[fileKey(rule.folder, entry)]); if (x.result !== false) { taken = er; entry.takenMaybe = x.result === null; status = "taken"; break; } }
        if (rule.action.op === "trash") dest = "Trash";
        else {
          try {
            const p = E.plan(rule, F, await E.tokenExtras(rule, F, { category: ev.category, title: ev.title }));
            dest = folderName(rule.folder) + "/" + p.dir + "/" + p.fileName;
            if (!dirExists.has(p.dir)) dirExists.set(p.dir, io.exists(E.joinPath(io.expand(rule.folder), p.dir)).catch(() => false));
            if (!(await dirExists.get(p.dir))) newDir = p.dir;
          } catch (err) { dest = ""; }
        }
        if (status !== "taken" && S.skip[rule.folder]?.[e.name]) status = "kept";
        else if (status === "match" && newDir && rule.action.mkdir === false) status = "nofolder";
      }
      return { entry, F, ev, status, taken, dest, newDir };
      } finally { tickProgress(); }
    })));
    if (token !== ED.dryToken) return;
    const all = rows.filter(Boolean).sort((a, b) => b.entry.mtimeMs - a.entry.mtimeMs);
    const by = (s) => all.filter((r) => r.status === s);
    const unread = readIssues.count - issues0;
    ED.dry = { match: by("match"), wait: by("wait"), taken: by("taken"), kept: by("kept"), nofolder: by("nofolder"), no: by("no"), total: entries.length, error,
      unread: unread > 0 ? { count: unread, last: readIssues.last } : null };
    renderDry(); renderFoot();
  }

  function renderDry() {
    const box = $("#edDry"); if (!box || !ED.dry) return;
    const D = ED.dry;
    const all = ED.rule.scope === "all";
    const op = ED.rule.action.op;
    const verb = op === "copy" ? "be copied" : op === "trash" ? "go to the Trash" : "move";
    const when = !all ? "" : !ED.isNew && ED.rule.on ? " when you save" : " when you turn it on";
    const sum = h("div", { class: "dry-sum" },
      h("span", null, h("b", null, String(D.total)), ` file${D.total === 1 ? "" : "s"} here now`),
      h("span", { class: "pill " + (op === "trash" && all ? "danger" : "match") }, all ? `${D.match.length} will ${verb}${when}` : `${D.match.length} fit`),
      D.wait.length ? h("span", { class: "pill wait" }, `${D.wait.length} would wait for ${AI()}`) : null,
      D.taken.length ? h("span", { class: "pill taken" }, `${D.taken.length} go to an earlier rule`) : null,
      D.kept.length ? h("span", { class: "pill taken" }, `${D.kept.length} you put back stay`) : null,
      D.nofolder.length ? h("span", { class: "pill wait" }, `${D.nofolder.length} need a folder that doesn't exist`) : null,
      !all && D.match.length ? h("span", { class: "where", style: "flex-basis:100%" }, "This rule sorts new files only, so these stay unless you move them with the button below.") : null);
    const unreadNote = D.unread ? h("div", { class: "notes err" },
      h("p", null, h("b", null, `Sorta couldn't read ${D.unread.count} file${D.unread.count > 1 ? "s" : ""}`), ", so they count as not fitting. ", D.unread.last),
      h("p", null, "Settings → File reading shows how Sorta reads files and can check again.")) : null;
    const list = h("ul", { class: "dry" });
    let i = 0;
    const newTag = (r) => r.newDir ? h("span", { class: "new-dir" }, " · creates " + r.newDir) : null;
    const row = (r) => {
      const li = h("li", { class: r.status, style: `--i:${i++}` });
      const sub = r.status === "match" ? h("small", null, h("span", { class: "arrow" }, "→ "), r.dest, newTag(r))
        : r.status === "wait" ? h("small", null, (r.ev.matched === true && ED.rule.action.classify ? `Waits for ${AI()} to pick the subfolder → ` : `Waits for ${AI()}, then → `) + r.dest)
        : r.status === "taken" ? h("small", null, r.entry.takenMaybe ? `Waits for ${AI()} in “${r.taken.name}” first` : `Goes to “${r.taken.name}” first`)
        : r.status === "kept" ? h("small", null, "You put this back with Undo, so Sorta leaves it")
        : r.status === "nofolder" ? h("small", null, `${r.newDir} doesn't exist, and this rule doesn't create folders, so it stays`)
        : h("small", null, whyNot(r));
      const btn = h("button", { class: "dry-row", type: "button", "aria-expanded": String(ED.expanded.has(r.entry.name)) }, extBadge(r.entry.name), h("span", { class: "nm" }, h("b", null, r.entry.name), sub), h("span", { class: "where" }, fmtSize(r.entry.size)));
      btn.addEventListener("click", () => { if (ED.expanded.has(r.entry.name)) ED.expanded.delete(r.entry.name); else ED.expanded.add(r.entry.name); renderDry(); });
      li.append(btn);
      if (ED.expanded.has(r.entry.name)) li.append(traceEl(r));
      return li;
    };
    const shown = [...D.match, ...D.wait, ...D.nofolder, ...D.taken, ...D.kept];
    shown.slice(0, 200).forEach((r) => list.append(row(r)));
    if (!shown.length) list.append(h("li", { class: "empty-row" }, "No file here fits this rule right now. New files that fit will be sorted once it's on."));
    if (D.no.length) {
      const more = h("button", { class: "dry-more", type: "button" }, ED.showAll ? `Hide the ${D.no.length} that don't fit` : `Show the ${D.no.length} that don't fit, and why`);
      more.addEventListener("click", () => { ED.showAll = !ED.showAll; renderDry(); });
      list.append(h("li", null, more));
      if (ED.showAll) D.no.slice(0, 300).forEach((r) => list.append(row(r)));
    }
    box.replaceChildren(h("div", { class: "dr-sec" }, sum, unreadNote, list));
  }
  function whyNot(r) { return failText(r.ev); }

  // ---- testing any file: facts built in the page from a dropped or picked File
  async function fileFacts(file) {
    const B = IO.Blobs, name = file.name;
    const entries = /\.(zip|xlsx|xlsm)$/i.test(name) ? await B.zipEntries(file).catch(() => null) : null;
    return E.makeFacts("/test", { name, size: file.size, mtimeMs: file.lastModified, birthtimeMs: file.lastModified }, {
      head: () => B.headOf(name, file, E.HEAD_BYTES, entries),
      archive: async () => (entries ? entries.map((e) => e.name) : []),
      xlsx: () => B.xlsxOf(file, entries),
      source: async () => [],
    });
  }
  function testZone() {
    const out = h("div", { id: "edTest" });
    const inp = h("input", { type: "file", id: "edTestFile", class: "vh" });
    const zone = h("label", { class: "dropzone", for: "edTestFile" }, inp,
      h("b", null, "Test any file"), h("span", null, "Drop a file here, or click to choose one. Nothing is moved."));
    const run = async (file) => {
      if (!file) return;
      const { rule } = edNormalized();
      out.replaceChildren(h("div", { class: "readout skel" }, h("span"), h("span")));
      try {
        const F = await fileFacts(file);
        const ev = await E.evaluate(rule, F, null);
        let dest = "";
        if (ev.result !== false) {
          if (rule.action.op === "trash") dest = "the Trash";
          else try { const p = E.plan(rule, F, await E.tokenExtras(rule, F)); dest = folderName(rule.folder) + "/" + p.dir + "/" + p.fileName; } catch (e) { dest = e.message; }
        }
        const verdict = ev.result === true ? h("span", { class: "pill match" }, "Fits") : ev.result === null ? h("span", { class: "pill wait" }, `${AI()} would decide`) : h("span", { class: "pill no" }, "Doesn't fit");
        const clear = h("button", { class: "btn ghost icon", type: "button", "aria-label": "Clear the test", onclick: () => out.replaceChildren() }, svg(ICON.x));
        out.replaceChildren(h("div", { class: "test-card" },
          h("div", { class: "dry-row" }, extBadge(file.name), h("span", { class: "nm" }, h("b", null, file.name), h("small", null, ev.result === false ? failText(ev) : "→ " + dest)), h("span", { style: "display:flex;gap:6px;align-items:center" }, verdict, clear)),
          traceEl({ ev }),
          E.hasLeaf(rule, "source") ? h("p", { class: "hint", style: "margin:0 10px 10px" }, "A dropped file doesn't carry its download address here, so “Downloaded from” always fails in this test.") : null));
      } catch (e) { out.replaceChildren(h("div", { class: "notes err" }, h("p", null, "Couldn't read that file: " + e.message))); }
    };
    inp.addEventListener("change", () => { run(inp.files[0]); inp.value = ""; });
    zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("over"));
    zone.addEventListener("drop", (e) => { e.preventDefault(); zone.classList.remove("over"); run(e.dataTransfer.files[0]); });
    return h("div", { class: "dr-sec" }, h("h3", null, "Test a file"), zone, out);
  }
  /* Each check for one file: ✓ passed, ✗ failed, ? Claude will answer, – not needed. */
  function traceEl(r) {
    const box = h("div", { class: "why" });
    const keys = [...r.ev.trace.keys()];
    const root = keys[keys.length - 1]; // evaluate() wraps the conditions in one "all" node, recorded last
    const ev = r.ev;
    const walk = (nodes, depth) => {
      for (const n of nodes) {
        const v = ev.trace.has(n) ? ev.trace.get(n) : undefined;
        const cls = v === true ? "y" : v === false ? "n" : v === null ? "u" : "s";
        const mark = v === true ? "✓" : v === false ? "✗" : v === null ? "?" : "–";
        const text = n.items ? (n.label || (n.type === "any" ? "One of these" : "All of these")) : (n.label ? n.label + " · " : "") + E.describeLeaf(n).text;
        box.append(h("div", { class: "ck " + cls, style: `padding-left:${depth * 14}px` }, h("i", null, mark), h("span", null, text + (v === undefined ? "  (not needed)" : v === null ? `  (${AI()} will answer)` : ""))));
        if (n.items) walk(n.items, depth + 1);
      }
    };
    if (root && root.items) walk(root.items, 0);
    return box;
  }

  // ------------------------------------------------------------------ helper modal
  async function openHelper(o = {}) {
    const modal = $("#helper");
    const folder = o.folder || $("#composerFolder").value || "~/Downloads";
    const st = { folder, files: [], picked: new Set(), q: "" };
    let preselect = o.pick || [];
    modal.hidden = false;
    const scrim = h("div", { class: "scrim on" });
    scrim.addEventListener("click", closeHelper);
    const folderSel = h("select", { class: "field", "aria-label": "Folder" }, ...folderOptions(folder));
    const search = h("input", { class: "field", type: "search", placeholder: "Filter by name or extension", "aria-label": "Filter files" });
    const list = h("ul", { class: "pick" }, h("li", { class: "empty-row" }, "Loading files…"));
    const dest = h("input", { class: "field mono", placeholder: "feeds (optional)", "aria-label": "Destination subfolder" });
    const count = h("span", { class: "where" }, "None picked");
    const go = h("button", { class: "btn primary", type: "button", disabled: true }, svg(ICON.spark), "Write the prompt");
    const result = h("div");
    const card = h("div", { class: "modal-card", role: "dialog", "aria-modal": "true", "aria-labelledby": "helperTitle" },
      h("div", { class: "modal-head" }, h("h2", { id: "helperTitle" }, "Pick files the rule should catch"), h("p", null, `${AI()} compares them with the other files in the folder and writes a prompt that targets them with exact checks.`)),
      h("div", { class: "modal-tools" }, folderSel, search),
      list,
      h("div", { class: "modal-foot" }, result,
        h("div", { class: "row" }, h("div", { class: "dest" }, h("span", { class: "where" }, "Put them in"), dest), count, h("button", { class: "btn ghost", type: "button", onclick: closeHelper }, "Cancel"), go)));
    modal.replaceChildren(scrim, card);
    if (!S.sample) { go.disabled = true; go.title = `${AI()} isn't available here`; }

    const load = async () => {
      list.replaceChildren(h("li", { class: "empty-row" }, "Loading files…"));
      try {
        const entries = (await S.io.list(st.folder)).filter(isCandidate).slice(0, 400);
        st.files = (await Promise.all(entries.map(async (e) => { try { return entryOf(e.name, await S.io.stat(E.joinPath(S.io.expand(st.folder), e.name))); } catch { return null; } }))).filter(Boolean).sort((a, b) => b.mtimeMs - a.mtimeMs);
      } catch (e) { st.files = []; list.replaceChildren(h("li", { class: "empty-row" }, `Can't open ${st.folder}: ${e.message}`)); return; }
      st.picked.clear();
      for (const n of preselect) if (st.files.some((f) => f.name === n)) st.picked.add(n);
      preselect = [];
      draw();
    };
    const draw = () => {
      const q = search.value.trim().toLowerCase();
      const shown = st.files.filter((f) => !q || f.name.toLowerCase().includes(q));
      if (!shown.length) { list.replaceChildren(h("li", { class: "empty-row" }, st.files.length ? "No file matches the filter." : "This folder has no files at the top level.")); }
      else list.replaceChildren(...shown.map((f, i) => {
        const cb = h("input", { type: "checkbox", checked: st.picked.has(f.name) });
        cb.addEventListener("change", () => { if (cb.checked) st.picked.add(f.name); else st.picked.delete(f.name); upd(); });
        return h("li", { style: `--i:${i}` }, h("label", null, cb, extBadge(f.name), h("b", null, f.name), h("small", null, `${fmtSize(f.size)} · ${fmtAgo(f.mtimeMs)}`)));
      }));
      upd();
    };
    const upd = () => { const n = st.picked.size; count.textContent = n ? `${n} picked` : "None picked"; go.disabled = !n || !S.sample; };
    folderSel.addEventListener("change", () => { st.folder = folderSel.value; result.replaceChildren(); load(); });
    search.addEventListener("input", draw);
    go.addEventListener("click", async () => {
      go.classList.add("busy");
      try {
        const picked = st.files.filter((f) => st.picked.has(f.name));
        const others = st.files.filter((f) => !st.picked.has(f.name));
        const out = await suggestPrompt(st.folder, picked, others, dest.value.trim());
        const text = String(out?.prompt || "").trim();
        if (!text) throw new Error(`${AI()} didn't suggest a prompt. Try picking files that have more in common.`);
        const use = h("button", { class: "btn primary", type: "button" }, "Use this prompt");
        use.addEventListener("click", async () => {
          closeHelper();
          $("#composerFolder").value = st.folder;
          const ta = $("#prompt"); ta.value = ""; ta.setSelectionRange(0, 0);
          await typeInto(ta, text);
          const db = $("#draftBtn"); if (!reduceMotion) db.animate([{ boxShadow: "0 0 0 0 var(--accent-soft)" }, { boxShadow: "0 0 0 8px var(--accent-soft)" }, { boxShadow: "0 0 0 0 var(--accent-soft)" }], { duration: 1200, iterations: 2 });
          db.focus();
        });
        result.replaceChildren(h("div", { class: "suggest" }, h("q", null, text), out?.why ? h("p", null, String(out.why)) : null, h("div", { class: "row" }, use)));
      } catch (e) { toast(claudeError(e) || e.message, { err: true }); }
      finally { go.classList.remove("busy"); }
    });
    await load();
    search.focus();
  }
  function closeHelper() { const m = $("#helper"); m.hidden = true; m.replaceChildren(); }

  // ------------------------------------------------------------------ export / import rules
  function exportJson() {
    return JSON.stringify({ app: "Sorta", version: 1, exported: new Date().toISOString(), rules: S.rules.map((r) => ({ ...stripRule(r), on: r.on })) }, null, 2);
  }
  function importRules(text) {
    let j;
    try { j = JSON.parse(text); } catch { throw new Error("That isn't valid JSON. Paste the whole export, starting with {."); }
    const list = Array.isArray(j) ? j : Array.isArray(j && j.rules) ? j.rules : [j];
    const added = []; const bad = [];
    for (const raw of list) {
      const { rule, error } = E.normalizeRule({ ...raw, id: undefined, on: false, sorted: 0, source: "import" });
      if (error) { bad.push((raw && raw.name) || "a rule"); continue; }
      S.rules.push(rule); added.push(rule);
      if (!S.settings.watched.includes(rule.folder)) S.settings.watched.push(rule.folder);
    }
    if (added.length) scheduleSummaries();
    return { added, bad };
  }
  function openPorter(mode) {
    const modal = $("#helper");
    modal.hidden = false;
    const scrim = h("div", { class: "scrim on" });
    scrim.addEventListener("click", closeHelper);
    const app = S.mode === "app" && S.io.saveDialog;
    const ta = h("textarea", { class: "field mono porter-text", id: "porterText", rows: 12, spellcheck: "false", "aria-label": mode === "export" ? "Exported rules" : "Rules to import" });
    const note = h("p", { class: "composer-note", hidden: true });
    const row = h("div", { class: "row" }, h("span", { class: "spacer" }));
    if (mode === "export") {
      ta.value = exportJson(); ta.readOnly = true;
      const copy = h("button", { class: "btn", type: "button" }, "Copy");
      copy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(ta.value); copy.textContent = "Copied"; setTimeout(() => (copy.textContent = "Copy"), 1500); }
        catch { ta.focus(); ta.select(); note.hidden = false; note.textContent = "Press ⌘C to copy the selected text."; }
      });
      row.append(copy);
      if (app) row.append(h("button", { class: "btn primary", type: "button", onclick: async () => {
        const p = await S.io.saveDialog("Sorta rules.json").catch(() => "");
        if (!p) return;
        try { await S.io.writeText(p, ta.value); toast(`Saved ${S.rules.length} rules to ${S.io.pretty(p)}`); closeHelper(); }
        catch (e) { note.hidden = false; note.className = "composer-note err"; note.textContent = e.message; }
      } }, "Save as file…"));
    } else {
      ta.placeholder = "Paste rules exported from Sorta";
      if (app) row.append(h("button", { class: "btn", type: "button", onclick: async () => {
        const p = await S.io.openDialog().catch(() => "");
        if (!p) return;
        try { ta.value = await S.io.readText(p); } catch (e) { note.hidden = false; note.className = "composer-note err"; note.textContent = e.message; }
      } }, "Choose file…"));
      row.append(h("button", { class: "btn primary", type: "button", onclick: () => {
        try {
          const { added, bad } = importRules(ta.value);
          if (!added.length) throw new Error(bad.length ? "None of those rules could be used." : "There are no rules in that text.");
          save(); closeHelper(); renderAll(); updateTray();
          toast(`Imported ${added.length} rule${added.length > 1 ? "s" : ""}. They're off until you turn them on.${bad.length ? ` Skipped ${bad.length}.` : ""}`);
        } catch (e) { note.hidden = false; note.className = "composer-note err"; note.textContent = e.message; }
      } }, "Import"));
    }
    row.prepend(h("button", { class: "btn ghost", type: "button", onclick: closeHelper }, "Close"));
    const card = h("div", { class: "modal-card", role: "dialog", "aria-modal": "true", "aria-labelledby": "porterTitle" },
      h("div", { class: "modal-head" },
        h("h2", { id: "porterTitle" }, mode === "export" ? `Export ${S.rules.length} rule${S.rules.length === 1 ? "" : "s"}` : "Import rules"),
        h("p", null, mode === "export" ? "A copy of your rules as text: keep it as a backup or import it on another Mac. Sorting history isn't included." : "Imported rules are added below yours and stay off until you turn them on.")),
      h("div", { class: "modal-body" }, ta),
      h("div", { class: "modal-foot" }, note, row));
    modal.replaceChildren(scrim, card);
    (mode === "export" ? ta : ta).focus();
  }

  // ------------------------------------------------------------------ composer & static wiring
  async function onDraft() {
    const ta = $("#prompt"), note = $("#composerNote");
    const text = ta.value.trim();
    note.hidden = true; note.classList.remove("err");
    if (!text) { ta.focus(); note.hidden = false; note.textContent = "Describe which files to catch and where they go, or pick one of the examples below."; return; }
    if (!S.sample) { note.hidden = false; note.classList.add("err"); note.textContent = `${AI()} isn't available in this window. Use Build by hand instead.`; return; }
    if (!S.ready) return;
    const btn = $("#draftBtn");
    btn.classList.add("busy");
    openPending(text);
    try {
      const res = await draftRule(text, $("#composerFolder").value || "~/Downloads");
      if (!ED.open) return;
      openEditor(res.rule, { isNew: true, notes: res.notes, unsure: res.unsure, dropped: res.dropped, pop: true });
    } catch (e) {
      closeEditor();
      const msg = claudeError(e);
      if (msg) { note.hidden = false; note.classList.add("err"); note.textContent = msg; }
    } finally { btn.classList.remove("busy"); }
  }

  function addFolderFlow() {
    if (S.mode === "app" && S.io.platform === "darwin") {
      S.io.chooseFolder().then((p) => { if (p) addWatched(p); }).catch((e) => toast(e.message, { err: true }));
      return;
    }
    const btn = $("#addFolderBtn");
    const inp = h("input", { class: "field mono", placeholder: "~/Documents/Inbox", "aria-label": "Folder path" });
    const form = h("form", { style: "display:flex;gap:6px;margin-top:4px" }, inp, h("button", { class: "btn small", type: "submit" }, "Add"));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const p = E.normalizeFolder(inp.value);
      if (!(await S.io.exists(p).catch(() => false))) { toast(`Can't find ${p}`, { err: true }); return; }
      form.replaceWith(btn); addWatched(p);
    });
    btn.replaceWith(form); inp.focus();
  }
  function addWatched(p) {
    p = E.normalizeFolder(p);
    if (!S.settings.watched.includes(p)) S.settings.watched.push(p);
    save(); renderFolders(); renderComposerFolders();
    $("#composerFolder").value = p;
    toast(`Added ${folderName(p)}. Write a rule for it to start sorting.`);
  }

  function wireStatic() {
    for (const b of $$("#views .view-btn")) b.addEventListener("click", () => setView(b.dataset.view));
    $("#pauseBtn").addEventListener("click", togglePause);
    $("#draftBtn").addEventListener("click", onDraft);
    $("#manualBtn").addEventListener("click", () => {
      const f = $("#composerFolder").value || "~/Downloads";
      openEditor({ id: E.newId(), name: "", on: false, folder: f, when: [{ type: "ext", values: [] }], action: { op: "move", to: "", rename: "" }, sorted: 0, createdAt: Date.now(), source: "manual" }, { isNew: true });
    });
    $("#helperBtn").addEventListener("click", () => { if (S.ready) openHelper(); });
    $("#micBtn").addEventListener("click", () => { if (S.ready) micToggle(); });
    $("#addFolderBtn").addEventListener("click", addFolderFlow);
    $("#askAllBtn").addEventListener("click", onAskAll);
    $("#clearActivityBtn").addEventListener("click", () => { if (S.actTab === "arrivals") S.arrivals = []; else S.activity = []; save(); renderActivity(); });
    for (const b of $$("#view-activity .seg button")) b.addEventListener("click", () => { S.actTab = b.dataset.tab; renderActivity(); });
    // a file dropped anywhere but a drop zone must not open in the window
    document.addEventListener("dragover", (e) => e.preventDefault());
    document.addEventListener("drop", (e) => { if (!e.target.closest || !e.target.closest(".dropzone")) e.preventDefault(); });
    $("#exportBtn").addEventListener("click", () => openPorter("export"));
    $("#importBtn").addEventListener("click", () => openPorter("import"));
    $("#scrim").addEventListener("click", closeEditor);
    const ta = $("#prompt");
    ta.addEventListener("input", () => autosize(ta));
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onDraft(); } });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { if (!$("#helper").hidden) closeHelper(); else if (ED.open) closeEditor(); }
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
  }

  boot().catch((e) => { console.error(e); toast("Sorta hit a problem starting: " + e.message, { err: true, ms: 10000 }); });
})();
