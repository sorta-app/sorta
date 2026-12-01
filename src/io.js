/* Sorta I/O: one interface, two backends.
   DesktopIO talks to the installed app's file system and commands.
   MockIO is an in-memory folder tree for the demo and local testing. */
(function (root) {
  "use strict";
  const E = root.SortaEngine;

  // ---------------------------------------------------------------- reading inside the page
  /* Byte-level readers that need no helper programs: plain text, .gz, and .zip/.xlsx (central directory). */
  const Blobs = (() => {
    const blobText = async (blob, n) => new TextDecoder("utf-8").decode(await blob.slice(0, n).arrayBuffer());
    async function streamText(stream, n) {
      const reader = stream.getReader(); const parts = []; let total = 0;
      try { while (total < n) { const { done, value } = await reader.read(); if (done) break; parts.push(value); total += value.length; } }
      finally { reader.cancel().catch(() => {}); }
      const all = new Uint8Array(Math.min(total, n)); let o = 0;
      for (const p of parts) { const take = Math.min(p.length, all.length - o); all.set(p.subarray(0, take), o); o += take; if (o >= all.length) break; }
      return new TextDecoder("utf-8").decode(all);
    }
    async function zipEntries(blob) {
      const tailLen = Math.min(blob.size, 65557);
      const tail = new DataView(await blob.slice(blob.size - tailLen).arrayBuffer());
      let eocd = -1;
      for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
      if (eocd < 0) return null;
      const count = tail.getUint16(eocd + 10, true), cdSize = tail.getUint32(eocd + 12, true), cdOff = tail.getUint32(eocd + 16, true);
      if (cdOff === 0xffffffff || cdOff + cdSize > blob.size) return null; // zip64 or damaged
      const cd = new DataView(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
      const dec = new TextDecoder(); const out = []; let p = 0;
      for (let i = 0; i < count && p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50; i++) {
        const nl = cd.getUint16(p + 28, true), el = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true);
        out.push({ name: dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl)), method: cd.getUint16(p + 10, true), comp: cd.getUint32(p + 20, true), off: cd.getUint32(p + 42, true) });
        p += 46 + nl + el + cl;
      }
      return out;
    }
    async function zipRead(blob, e, n) {
      const lh = new DataView(await blob.slice(e.off, e.off + 30).arrayBuffer());
      if (lh.byteLength < 30 || lh.getUint32(0, true) !== 0x04034b50) return "";
      const start = e.off + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
      const data = blob.slice(start, start + e.comp);
      if (e.method === 0) return blobText(data, n);
      if (e.method === 8 && typeof DecompressionStream !== "undefined") return streamText(data.stream().pipeThrough(new DecompressionStream("deflate-raw")), n).catch(() => "");
      return "";
    }
    const isGz = (name) => /\.gz$/i.test(name) && !/\.(tar\.gz|tgz)$/i.test(name);
    const singleText = (entries) => {
      const files = (entries || []).filter((e) => !e.name.endsWith("/") && !/(^|\/)(__MACOSX\/|\.DS_Store$)/.test(e.name));
      return files.length && files.length <= 3 ? files.find((e) => /\.(xml|csv|tsv|txt|yml|yaml|json)$/i.test(e.name)) : null;
    };
    async function headOf(name, blob, n, entries) {
      if (isGz(name) && typeof DecompressionStream !== "undefined") return streamText(blob.stream().pipeThrough(new DecompressionStream("gzip")), n).catch(() => "");
      if (/\.zip$/i.test(name)) {
        const inner = singleText(entries || (await zipEntries(blob).catch(() => null)));
        if (inner) return zipRead(blob, inner, n);
      }
      return blobText(blob, n);
    }
    async function xlsxOf(blob, entries) {
      entries = entries || (await zipEntries(blob).catch(() => null));
      if (!entries) return [];
      const num = (e) => Number((/sheet(\d+)\.xml$/i.exec(e.name) || [])[1] || 0);
      const sheet = entries.filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.name)).sort((a, b) => num(a) - num(b))[0];
      if (!sheet) return [];
      const ss = entries.find((e) => e.name === "xl/sharedStrings.xml");
      return E.parseXlsxHeader(await zipRead(blob, sheet, 200000), ss ? await zipRead(blob, ss, 400000) : "");
    }
    return { blobText, streamText, zipEntries, zipRead, headOf, xlsxOf, isGz };
  })();

  function semaphore(n) {
    let active = 0;
    const q = [];
    const next = () => { if (active < n && q.length) { active++; const { fn, res, rej } = q.shift(); fn().then(res, rej).finally(() => { active--; next(); }); } };
    return (fn) => new Promise((res, rej) => { q.push({ fn, res, rej }); next(); });
  }

  // ---------------------------------------------------------------- desktop
  function DesktopIO(desktop) {
    const fs = desktop.fs, cp = desktop.childProcess, os = desktop.os, shell = desktop.shell;
    const gate = semaphore(4);
    const io = { mode: "app", home: "", platform: "darwin", tools: {}, desktop };

    io.init = async () => {
      io.platform = await os.platform().catch(() => "darwin");
      io.home = (await os.homedir()).replace(/\\/g, "/").replace(/\/+$/, "");
      const win = io.platform === "win32";
      io.tools.head = win ? "" : "/usr/bin/head";
      io.tools.tar = win ? "tar" : (await firstExisting(["/usr/bin/bsdtar", "/usr/bin/tar", "/bin/tar"])) || "tar";
      io.tools.curl = win ? "curl" : (await firstExisting(["/usr/bin/curl", "/usr/local/bin/curl", "/opt/homebrew/bin/curl"])) || "curl";
      io.tools.ffmpeg = await firstExisting(win ? [] : ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"]);
      io.tools.sips = io.platform === "darwin" ? "/usr/bin/sips" : "";
      io.tools.sqlite3 = win ? "" : await firstExisting(["/usr/bin/sqlite3", "/opt/homebrew/bin/sqlite3", "/usr/local/bin/sqlite3"]);
      // the Mac app has its own folder (~/Library/Application Support/Sorta); the artifact uses ~/.sorta
      io.dataDir = (desktop.host && (await desktop.host.info().catch(() => ({}))).dataDir) || io.home + "/.sorta";
      await fs.mkdir(io.dataDir + "/tmp", { recursive: true }).catch(() => {});
      await io.cleanPeeks();
      if (!unix()) { io.reading.procOk = false; io.reading.readOk = false; } // the app runs the full check once it knows the folders
    };
    async function firstExisting(paths) {
      for (const p of paths) if (await fs.exists(p).catch(() => false)) return p;
      return "";
    }

    io.expand = (p) => {
      p = String(p || "").replace(/\\/g, "/");
      if (p === "~") return io.home;
      if (p.startsWith("~/")) return io.home + p.slice(1);
      return p;
    };
    io.pretty = (abs) => {
      abs = String(abs || "").replace(/\\/g, "/");
      if (io.home && (abs === io.home || abs.startsWith(io.home + "/"))) return "~" + abs.slice(io.home.length);
      return abs;
    };
    io.list = (p) => fs.readdir(io.expand(p));
    io.stat = (p) => fs.stat(io.expand(p));
    io.exists = (p) => fs.exists(io.expand(p));
    io.mkdirp = (p) => fs.mkdir(io.expand(p), { recursive: true });
    io.realpath = async (p) => (await fs.realpath(io.expand(p))).replace(/\\/g, "/");
    io.rename = (a, b) => fs.rename(io.expand(a), io.expand(b));
    io.copy = (a, b) => fs.copyFile(io.expand(a), io.expand(b));
    io.trash = (p) => shell.trashItem(io.expand(p));
    io.reveal = (p) => shell.showItemInFolder(io.expand(p));
    io.open = (p) => shell.openPath(io.expand(p));
    io.readText = (p) => fs.readFile(io.expand(p), "utf8");
    io.writeText = async (p, s) => {
      const abs = io.expand(p);
      await fs.writeFile(abs + ".tmp", s, "utf8");
      await fs.rename(abs + ".tmp", abs);
    };
    io.writeBytes = (p, bytes) => fs.writeFile(io.expand(p), bytes);
    io.readBase64 = (p) => fs.readFile(io.expand(p), "base64");
    io.readBytes = async (p) => new Uint8Array(await new Blob([await fs.readFile(io.expand(p))]).arrayBuffer());
    io.remove = (p) => fs.rm(io.expand(p), { force: true });
    io.notify = (body) => desktop.notification.show({ body: String(body).slice(0, 300) });

    /* Runs a program with arguments (no shell), collecting output. */
    io.run = (cmd, args, opts = {}) => gate(() => new Promise((resolve, reject) => {
      const timeout = opts.timeout || 20000;
      const cap = opts.maxBytes || 4 * 1048576;
      let out = "", err = "", done = false, exitTimer = null;
      let p;
      try { p = cp.spawn(cmd, args || [], opts.cwd ? { cwd: opts.cwd } : {}); }
      catch (e) { reject(e); return; }
      const finish = (e, code) => {
        if (done) return;
        done = true;
        clearTimeout(timer); clearTimeout(exitTimer);
        if (e) reject(e); else resolve({ stdout: out, stderr: err, code });
      };
      const timer = setTimeout(() => { p.kill("SIGKILL").catch(() => {}); finish(new Error("ETIMEDOUT: " + cmd + " took too long")); }, timeout);
      const text = (c) => (typeof c === "string" ? c : c == null ? "" : new TextDecoder().decode(c instanceof Uint8Array ? c : new Uint8Array(c)));
      p.stdout.on("data", (c) => { if (out.length < cap) out += text(c); });
      p.stderr.on("data", (c) => { if (err.length < 65536) err += text(c); });
      p.on("error", (e) => finish(e));
      p.on("close", (code) => finish(null, code));
      // output can still be arriving when "exit" fires; "close" means it's all here
      p.on("exit", (code) => { exitTimer = setTimeout(() => finish(null, code), 1500); });
      if (opts.input != null) p.stdin.write(opts.input).then(() => p.stdin.end()).catch(() => {});
    }));
    io.spawn = (cmd, args) => cp.spawn(cmd, args || []);

    const unix = () => io.platform !== "win32";
    const sh = (script, args, opts) => io.run("/bin/sh", ["-c", script, "sh", ...args], opts);
    const memberPattern = (m) => m.replace(/[\\\[\]*?]/g, "\\$&"); // tar member names are glob patterns

    /* Helper programs (head, bsdtar, gzip) are the cheap way to read the start of a big file.
       If they don't answer in this window, files are read directly instead (up to READ_MAX). */
    const READ_MAX = 128 * 1048576, ZIP_READ_MAX = 64 * 1048576;
    // bigger files are still read whole (the only way the app can read), but one at a time,
    // and what was found is remembered so each big file is read once
    const BIG_MAX = 1536 * 1048576;
    const bigLane = semaphore(1);
    const cache = { lists: {}, heads: {}, dirty: false, loaded: false };
    const cacheKey = (abs, st) => abs + "|" + st.size + "|" + Math.round(st.mtimeMs);
    async function loadCache() {
      if (cache.loaded) return;
      cache.loaded = true;
      try { const j = JSON.parse(await fs.readFile(io.dataDir + "/read-cache.json", "utf8")); cache.lists = j.lists || {}; cache.heads = j.heads || {}; } catch {}
    }
    let cacheTimer = null;
    function saveCache() {
      cache.dirty = true;
      clearTimeout(cacheTimer);
      cacheTimer = setTimeout(async () => {
        const trim = (o, n) => { const k = Object.keys(o); for (const x of k.slice(0, Math.max(0, k.length - n))) delete o[x]; };
        trim(cache.lists, 3000); trim(cache.heads, 30);
        try { await fs.writeFile(io.dataDir + "/read-cache.json", JSON.stringify({ lists: cache.lists, heads: cache.heads }), "utf8"); cache.dirty = false; } catch {}
      }, 2000);
    }
    /* Helpers can't open files in protected folders, but they can open a copy the app makes in
       ~/.sorta. Used only for what the app can't read itself (files over BIG_MAX, .7z/.rar/.tar,
       unpacking). One at a time; the copy is deleted right after and the answer is remembered,
       so each file is copied once. The original is never touched. */
    const PEEK_MAX = 8 * 1073741824;
    const peekDir = () => io.dataDir + "/tmp/peek";
    const peekLane = semaphore(1);
    let peekSeq = 0;
    async function freeBytes() {
      try {
        const r = await io.run("/bin/df", ["-k", io.dataDir], { timeout: 5000 });
        const n = Number(r.stdout.trim().split("\n").pop().split(/\s+/)[3]) * 1024;
        return Number.isFinite(n) && n > 0 ? n : Infinity;
      } catch { return Infinity; }
    }
    const gb = (n) => (n / 1073741824).toFixed(n >= 10 * 1073741824 ? 0 : 1) + " GB";
    async function peek(abs, st, fn) {
      if (io.reading.procOk === false) throw new Error(`${baseName(abs)} can't be checked: helper programs don't run in this window.`);
      if (st.size > PEEK_MAX) throw new Error(`${baseName(abs)} is ${gb(st.size)}, over the ${gb(PEEK_MAX)} Sorta will copy to check.`);
      return peekLane(async () => {
        if ((await freeBytes()) < st.size + 2 * 1073741824) throw new Error(`Not enough free disk space to copy ${baseName(abs)} (${gb(st.size)}) for checking.`);
        await fs.mkdir(peekDir(), { recursive: true });
        const ext = (/(\.tar)?\.[^./]+$/i.exec(baseName(abs)) || [""])[0];
        const copy = `${peekDir()}/${Date.now().toString(36)}-${peekSeq++}${ext}`;
        try { await fs.copyFile(abs, copy); io.reading.peeked++; return await fn(copy); }
        finally { await fs.rm(copy, { force: true }).catch(() => {}); }
      });
    }
    // left over if the app quit mid-check
    io.cleanPeeks = () => fs.rm(peekDir(), { recursive: true, force: true }).catch(() => {});
    io.reading = { procOk: null, readOk: null, spotlightOk: null, peekOk: null, note: "", direct: 0, viaProc: 0, big: 0, cached: 0, peeked: 0, probes: [] };
    /* Step-by-step: can helpers run, read a small file, pass 256 KB back, and read inside each watched folder?
       The first failing step says why (macOS privacy settings show up as "Operation not permitted"). */
    io.checkProcesses = async (folders = []) => {
      const r0 = io.reading;
      r0.probes = [];
      const probe = async (label, fn) => {
        try { const detail = await fn(); r0.probes.push({ label, ok: true, detail: detail || "" }); return true; }
        catch (e) { r0.probes.push({ label, ok: false, detail: e.message }); return false; }
      };
      const why = (r) => (r.stderr || "").trim().split("\n").pop() || (r.stdout ? `got ${r.stdout.length} bytes, not the file` : "no output") + ` (exit ${r.code})`;
      r0.procOk = await probe("Run a helper program", async () => {
        const r = await io.run("/bin/echo", ["sorta-ok"], { timeout: 6000 });
        if (!/sorta-ok/.test(r.stdout)) throw new Error(why(r));
      });
      if (!r0.procOk) { r0.readOk = false; r0.note = r0.probes[0].detail; return false; }
      const probeFile = io.dataDir + "/tmp/read-check.txt";
      await fs.writeFile(probeFile, "sorta-read-check\n" + "x".repeat(300000), "utf8").catch(() => {});
      const small = await probe("Read a small file in " + io.pretty(io.dataDir), async () => {
        const r = await io.run(io.tools.head, ["-c", "32", probeFile], { timeout: 8000 });
        if (!r.stdout.startsWith("sorta-read-check")) throw new Error(why(r));
      });
      const big = await probe("Pass 256 KB back to the app", async () => {
        const r = await io.run(io.tools.head, ["-c", String(E.HEAD_BYTES), probeFile], { timeout: 8000, maxBytes: E.HEAD_BYTES * 2 });
        if (!r.stdout.startsWith("sorta-read-check")) throw new Error(why(r));
        if (r.stdout.length < E.HEAD_BYTES * 0.9) throw new Error(`only ${r.stdout.length} of ${E.HEAD_BYTES} bytes arrived`);
      });
      let inFolders = true;
      for (const f of folders.slice(0, 4)) {
        const abs = io.expand(f);
        let file = "";
        try { file = ((await fs.readdir(abs)).find((e) => e.isFile && !e.name.startsWith(".")) || {}).name || ""; } catch {}
        if (!file) continue;
        const ok = await probe(`Read a file in ${f}`, async () => {
          const st = await fs.stat(abs + "/" + file);
          const r = await io.run(io.tools.head, ["-c", "32", abs + "/" + file], { timeout: 8000 });
          if (st.size > 0 && !r.stdout) throw new Error(why(r));
        });
        inFolders = inFolders && ok;
      }
      r0.readOk = small && big && inFolders;
      r0.note = r0.readOk ? "" : (r0.probes.find((p) => !p.ok) || {}).detail || "";
      // when a folder is closed to helpers, check the way around it: a copy in ~/.sorta
      const closed = r0.probes.find((p) => !p.ok && /^Read a file in /.test(p.label));
      r0.peekOk = null;
      if (closed && small) {
        const f = closed.label.slice("Read a file in ".length), abs = io.expand(f);
        let pick = null;
        try {
          for (const e of (await fs.readdir(abs)).filter((e) => e.isFile && !e.name.startsWith(".")).slice(0, 40)) {
            const st = await fs.stat(abs + "/" + e.name).catch(() => null);
            if (st && st.size > 0 && st.size < 32 * 1048576) { pick = { path: abs + "/" + e.name, st }; break; }
          }
        } catch {}
        if (pick) r0.peekOk = await probe(`Read a copy of a file from ${f}`, async () => {
          const out = await peek(pick.path, pick.st, async (c) => (await io.run(io.tools.head, ["-c", "32", c], { timeout: 8000 })).stdout);
          r0.peeked--; // a check, not a file read
          if (!out) throw new Error("the helper couldn't read the copy either");
          return "";
        });
      }
      if (io.platform === "darwin" && folders.length) {
        const f = folders[0];
        r0.spotlightOk = await probe(`Ask Spotlight where files in ${f} came from`, async () => {
          const map = await io.spotlightSources(io.expand(f), true);
          if (!map.size) throw new Error("Spotlight returned no download addresses for this folder");
          return `${map.size} files with an address`;
        });
      }
      return r0.procOk;
    };
    // helpers are used for reading only when they passed every step; otherwise files are opened directly
    const procs = () => unix() && io.reading.procOk !== false && io.reading.readOk !== false;
    io.openPrivacySettings = (pane = "Privacy_AllFiles") =>
      io.run("/usr/bin/open", ["x-apple.systempreferences:com.apple.preference.security?" + pane], { timeout: 8000 });
    /* The whole file as a Blob: small files right away, big ones (over max) one at a time. */
    /* The whole file as a Blob: small files right away, big ones (over max) one at a time.
       null when the app won't hand over a file that big; that size is learned (the first
       refusal sets it), so bigger files go straight to a copy. */
    let wholeLimit = BIG_MAX + 1;
    async function bytesOf(abs, max, st) {
      st = st || (await fs.stat(abs));
      if (st.size >= wholeLimit) return null;
      const read = async () => {
        try { const b = await fs.readFile(abs); io.reading.direct++; if (st.size > max) io.reading.big++; return new Blob([b]); }
        catch (e) {
          if (!/EFBIG|ERR_FS_FILE_TOO_LARGE|too (big|large)|allocation failed|out of memory/i.test(e.message)) throw e;
          wholeLimit = Math.min(wholeLimit, st.size);
          return null;
        }
      };
      return st.size > max ? bigLane(read) : read();
    }
    /* For a file the helpers can't open. Big files are read from a copy once copies are known to
       work; otherwise the file is read whole, and a copy is the fallback when that's refused. */
    async function readSomehow(abs, st, max, fromBlob, fromCopy) {
      if (io.reading.peekOk && st.size > max) return peek(abs, st, fromCopy);
      const blob = await bytesOf(abs, max, st);
      const r = blob ? await fromBlob(blob) : null;
      return r != null ? r : peek(abs, st, fromCopy);
    }
    const baseName = (abs) => abs.slice(abs.lastIndexOf("/") + 1);
    const singleTextName = (names) => {
      const files = (names || []).filter((e) => !e.endsWith("/") && !/(^|\/)(__MACOSX\/|\.DS_Store$)/.test(e));
      return files.length && files.length <= 3 ? files.find((e) => /\.(xml|csv|tsv|txt|yml|yaml|json)$/i.test(e)) : null;
    };
    const HEAD_CACHE_FROM = 16 * 1048576; // remember the start of text files bigger than this

    /* Reading with helpers. These only work where helpers can open the file: anywhere when the
       probes pass, and always on a copy in ~/.sorta. */
    async function procList(abs) {
      const r = await io.run(io.tools.tar, ["-tf", abs], { timeout: 60000, maxBytes: 2 * 1048576 });
      if (!r.stdout) throw new Error(`${baseName(abs)}: ${(r.stderr || "").trim().split("\n").pop() || "couldn't list what's inside the archive"}`);
      return r.stdout.split(/\r?\n/).filter(Boolean).slice(0, 5000);
    }
    const tarRead = async (abs, member, n) =>
      (await sh('"$1" -xOf "$2" "$3" 2>/dev/null | head -c "$4"', [io.tools.tar, abs, memberPattern(member), String(n)], { timeout: 60000, maxBytes: n * 2 })).stdout;
    async function procHead(abs, n) {
      if (/\.gz$/i.test(abs) && !/\.(tar\.gz|tgz)$/i.test(abs)) return (await sh('gzip -dc -- "$1" 2>/dev/null | head -c "$2"', [abs, String(n)], { timeout: 15000, maxBytes: n * 2 })).stdout;
      if (/\.zip$/i.test(abs)) {
        const inner = singleTextName(await procList(abs).catch(() => []));
        return inner ? tarRead(abs, inner, n) : "";
      }
      return (await io.run(io.tools.head, ["-c", String(n), abs], { timeout: 10000, maxBytes: n * 2 })).stdout;
    }
    async function procXlsx(abs) {
      const entries = await procList(abs);
      const num = (e) => Number((/sheet(\d+)\.xml$/i.exec(e) || [])[1] || 0);
      const sheet = entries.filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e)).sort((a, b) => num(a) - num(b))[0];
      if (!sheet) return null;
      const sheetXml = await tarRead(abs, sheet, 200000);
      if (!sheetXml) return null;
      return E.parseXlsxHeader(sheetXml, entries.includes("xl/sharedStrings.xml") ? await tarRead(abs, "xl/sharedStrings.xml", 400000) : "");
    }

    /* The first n bytes of a file's text. Feeds are often compressed, so a .gz is read
       decompressed, and a .zip holding just one text file is read from inside. */
    io.readHead = async (p, n = E.HEAD_BYTES) => {
      const abs = io.expand(p);
      if (procs()) {
        try { const t = await procHead(abs, n); if (t) { io.reading.viaProc++; return t; } } catch {}
      }
      const st = await fs.stat(abs);
      const key = cacheKey(abs, st);
      await loadCache();
      if (cache.heads[key] != null) { io.reading.cached++; return cache.heads[key]; }
      const isZip = /\.zip$/i.test(abs);
      // a zip's text is only read when it holds a single text file (a zipped feed)
      if (isZip && !singleTextName(await io.listArchive(abs))) return "";
      const head = await readSomehow(abs, st, isZip ? ZIP_READ_MAX : READ_MAX, (b) => Blobs.headOf(abs, b, n), (c) => procHead(c, n));
      if (st.size > HEAD_CACHE_FROM) { cache.heads[key] = head; saveCache(); }
      return head;
    };
    io.listArchive = async (p) => {
      const abs = io.expand(p);
      const zipLike = /\.(zip|xlsx|xlsm)$/i.test(abs);
      if (procs()) {
        try { const names = await procList(abs); io.reading.viaProc++; return names; }
        catch (e) { if (!zipLike) throw e; }
      }
      // listing an archive here means reading it whole (or copying it), so each list is remembered
      const st = await fs.stat(abs);
      const key = cacheKey(abs, st);
      await loadCache();
      if (cache.lists[key]) { io.reading.cached++; return cache.lists[key]; }
      // .7z, .rar and .tar only through a copy; zips the in-page reader can't parse fall back to one
      const fromBlob = async (b) => { const es = await Blobs.zipEntries(b); return es ? es.map((e) => e.name) : null; };
      const names = (zipLike ? await readSomehow(abs, st, ZIP_READ_MAX, fromBlob, procList) : await peek(abs, st, procList)).slice(0, 3000);
      cache.lists[key] = names; saveCache();
      return names;
    };
    /* Column names from the first row of an Excel workbook's first sheet. */
    io.xlsxHeader = async (p) => {
      const abs = io.expand(p);
      if (procs()) {
        try { const h = await procXlsx(abs); if (h) return h; } catch {}
      }
      const st = await fs.stat(abs);
      return (await readSomehow(abs, st, ZIP_READ_MAX, (b) => Blobs.xlsxOf(b), procXlsx)) || [];
    };

    /* Download addresses from Spotlight's index: one query per folder, kept for a minute.
       Works even when helpers can't open the files, because Spotlight answers, not the file. */
    const spot = new Map();
    function parseMdfind(out, dir) {
      const map = new Map();
      let cur = null;
      for (const line of out.split("\n")) {
        const m = /^(.*?) {3}kMDItemWhereFroms = (.*)$/.exec(line);
        if (m) {
          cur = null;
          if (m[2].trim() === "(null)") continue;
          cur = [];
          if (m[1].startsWith(dir + "/") && !m[1].slice(dir.length + 1).includes("/")) map.set(m[1].slice(dir.length + 1), cur);
          continue;
        }
        if (!cur) continue;
        const q = /^\s*"((?:[^"\\]|\\.)*)",?\s*$/.exec(line);
        if (q) cur.push(q[1].replace(/\\(["\\])/g, "$1"));
        else if (/^\s*\)\s*$/.test(line)) cur = null;
      }
      return map;
    }
    io.spotlightSources = (dirAbs, fresh) => {
      const c = spot.get(dirAbs);
      if (c && !fresh && Date.now() - c.t < 60000) return c.p;
      const p = io.run("/usr/bin/mdfind", ["-onlyin", dirAbs, "-attr", "kMDItemWhereFroms", 'kMDItemWhereFroms == "*"'], { timeout: 30000, maxBytes: 32 * 1048576 })
        .then((r) => parseMdfind(r.stdout, dirAbs));
      spot.set(dirAbs, { t: Date.now(), p });
      p.catch(() => spot.delete(dirAbs));
      return p;
    };

    /* Download lists the browsers keep themselves. macOS blocks helper programs in Downloads, so the
       address it saves on the file can't be read there; the browsers' own lists aren't blocked.
       Chromium browsers keep theirs in each profile's "History" database (read in place, read-only,
       without locking, so a running browser is never disturbed); Safari in Downloads.plist. Only the
       download list is read: the saved path and the addresses of each download. */
    const CHROMIUMS = [["Google/Chrome", "Chrome"], ["Google/Chrome Beta", "Chrome Beta"], ["Google/Chrome Canary", "Chrome Canary"], ["Chromium", "Chromium"],
      ["BraveSoftware/Brave-Browser", "Brave"], ["Microsoft Edge", "Edge"], ["Arc/User Data", "Arc"], ["Vivaldi", "Vivaldi"],
      ["Yandex/YandexBrowser", "Yandex Browser"], ["com.operasoftware.Opera", "Opera"], ["com.operasoftware.OperaGX", "Opera GX"]];
    let dlLists = null, dlListsT = 0;
    const dlCache = new Map();
    const nfc = (x) => String(x).normalize("NFC");
    async function downloadLists() {
      if (dlLists && Date.now() - dlListsT < 600000) return dlLists;
      const base = io.home + "/Library/Application Support/", out = [];
      for (const [dir, label] of CHROMIUMS) {
        const d = base + dir;
        if (!(await fs.exists(d).catch(() => false))) continue;
        if (await fs.exists(d + "/History").catch(() => false)) out.push({ kind: "chromium", path: d + "/History", label });
        for (const e of await fs.readdir(d).catch(() => [])) {
          if (e.isDirectory && /^(Default|Profile \d+)$/.test(e.name) && (await fs.exists(`${d}/${e.name}/History`).catch(() => false))) {
            out.push({ kind: "chromium", path: `${d}/${e.name}/History`, label: label + (e.name === "Default" ? "" : " · " + e.name) });
          }
        }
      }
      const safari = io.home + "/Library/Safari/Downloads.plist";
      if (await fs.exists(safari).catch(() => false)) out.push({ kind: "safari", path: safari, label: "Safari" });
      dlListsT = Date.now();
      return (dlLists = out);
    }
    const sqlUri = (p) => "file:" + p.replace(/%/g, "%25").replace(/\?/g, "%3F").replace(/#/g, "%23") + "?immutable=1";
    const DL_SQL = "select target_path as p, " +
      "substr(coalesce((select url from downloads_url_chains c where c.id = d.id order by chain_index desc limit 1), ''), 1, 400) as u, " +
      "substr(coalesce(tab_url, ''), 1, 400) as t, substr(coalesce(referrer, ''), 1, 400) as r, substr(coalesce(site_url, ''), 1, 400) as s " +
      "from downloads d where target_path <> '' order by start_time desc limit 6000";
    const keepUrl = (u) => typeof u === "string" && u && !/^(data|about|chrome|file):/i.test(u);
    async function readChromium(path) {
      if (!io.tools.sqlite3) return new Map();
      const r = await io.run(io.tools.sqlite3, ["-readonly", "-json", sqlUri(path), DL_SQL], { timeout: 15000, maxBytes: 16 * 1048576 });
      if (r.code !== 0) throw new Error((r.stderr || "sqlite3 failed").trim().split("\n").pop());
      const map = new Map();
      for (const row of r.stdout.trim() ? JSON.parse(r.stdout) : []) {
        const k = nfc(row.p);
        if (map.has(k)) continue; // newest first: a name downloaded twice keeps the latest
        map.set(k, [...new Set([row.u, row.t, row.r, row.s].filter(keepUrl))]);
      }
      return map;
    }
    async function readSafari(path) {
      const tmp = `${io.dataDir}/tmp/safari-downloads-${peekSeq++}.plist`;
      try {
        await fs.writeFile(tmp, await fs.readFile(path)); // Safari's folder is open to the app, not to plutil
        const r = await io.run("/usr/bin/plutil", ["-convert", "xml1", "-o", "-", tmp], { timeout: 15000, maxBytes: 16 * 1048576 });
        const doc = new DOMParser().parseFromString(r.stdout, "application/xml");
        const map = new Map();
        for (const d of doc.querySelectorAll("plist > dict > array > dict")) {
          const kids = [...d.children], val = (key) => { const i = kids.findIndex((x) => x.tagName === "key" && x.textContent === key); return i >= 0 && kids[i + 1] ? kids[i + 1].textContent : ""; };
          const p = val("DownloadEntryPath"), u = val("DownloadEntryURL");
          if (p && keepUrl(u)) map.set(nfc(io.expand(p)), [u]);
        }
        return map;
      } finally { await fs.rm(tmp, { force: true }).catch(() => {}); }
    }
    /* One list, read again once the browser has changed it (at most every 3 seconds). */
    async function listMap(l) {
      const st = await fs.stat(l.path).catch(() => null);
      if (!st) return new Map();
      let c = dlCache.get(l.path);
      if (c && (c.mtime === st.mtimeMs || Date.now() - c.t < 3000)) return c.busy || c.map;
      if (c && c.busy) return c.busy;
      c = c || { map: new Map(), mtime: 0, t: 0 };
      c.busy = (l.kind === "safari" ? readSafari(l.path) : readChromium(l.path))
        .then((m) => { c.map = m; c.err = ""; return m; }, (e) => { c.err = e.message; return c.map; })
        .finally(() => { c.mtime = st.mtimeMs; c.t = Date.now(); c.busy = null; });
      dlCache.set(l.path, c);
      return c.busy;
    }
    async function browserSources(abs) {
      const k = nfc(abs);
      for (const l of await downloadLists()) {
        const hit = (await listMap(l)).get(k);
        if (hit && hit.length) return hit;
      }
      return null;
    }
    /* What Settings shows: which lists Sorta found and how many downloads each holds. */
    io.downloadListsInfo = async () => {
      const out = [];
      for (const l of await downloadLists()) {
        const m = await listMap(l);
        const c = dlCache.get(l.path) || {};
        out.push({ label: l.label, count: m.size, err: c.err || "" });
      }
      return out;
    };

    /* The addresses a file was downloaded from: the ones macOS saved on the file, else the browsers'
       own download lists. A file that has just arrived can be a few seconds ahead of the browser
       writing its list, so a new file is looked up again for a little while. */
    io.whereFrom = async (p) => {
      if (io.platform !== "darwin") return [];
      const abs = io.expand(p);
      if (procs()) {
        const r = await sh('xattr -px com.apple.metadata:kMDItemWhereFroms "$1" 2>/dev/null | xxd -r -p | plutil -convert json -o - - 2>/dev/null', [abs], { timeout: 8000 });
        try { const a = JSON.parse(r.stdout); if (Array.isArray(a) && a.length) return a.filter((x) => typeof x === "string"); } catch {}
      } else if (io.reading.spotlightOk !== false && io.reading.procOk) {
        const dir = abs.slice(0, abs.lastIndexOf("/")), name = abs.slice(dir.length + 1);
        let map = await io.spotlightSources(dir).catch(() => new Map());
        if (!map.has(name) && Date.now() - (spot.get(dir) || { t: 0 }).t > 5000) map = await io.spotlightSources(dir, true).catch(() => new Map());
        if (map.get(name)?.length) return map.get(name);
      }
      const st = await fs.stat(abs).catch(() => null);
      const born = st ? Math.max(st.birthtimeMs || 0, st.mtimeMs || 0) : 0;
      for (;;) {
        const hit = await browserSources(abs).catch(() => null);
        if (hit) return hit;
        if (!born || Date.now() - born > 15000) return [];
        await new Promise((res) => setTimeout(res, 3000));
      }
    };

    /* Unpacks an archive into destDir (which must not exist yet). */
    async function unpackWith(a, d) {
      const zip = /\.zip$/i.test(a) && io.platform === "darwin";
      const r = zip ? await io.run("/usr/bin/ditto", ["-x", "-k", a, d], { timeout: 600000 }) : await io.run(io.tools.tar, ["-xf", a, "-C", d], { timeout: 600000 });
      if (r.code !== 0) throw new Error((r.stderr || "Couldn't unpack the archive").trim().split("\n").pop());
    }
    io.unpack = async (archive, destDir) => {
      const a = io.expand(archive), d = io.expand(destDir);
      if (procs()) { await fs.mkdir(d, { recursive: true }); return unpackWith(a, d); }
      // helpers can't open files here: unpack a copy inside ~/.sorta, then move the result into place
      const st = await fs.stat(a);
      const stage = `${peekDir()}/unpack-${Date.now().toString(36)}-${peekSeq++}`;
      try {
        await peek(a, st, async (c) => { await fs.mkdir(stage, { recursive: true }); await unpackWith(c, stage); });
        await fs.rename(stage, d);
      } finally { await fs.rm(stage, { recursive: true, force: true }).catch(() => {}); }
    };

    /* Best effort: puts back a file this app moved to the Trash, if it's still there under its name. */
    io.untrash = async (name, to) => {
      const t = io.home + "/.Trash/" + name;
      if (!(await fs.exists(t).catch(() => false))) return false;
      if (await fs.exists(io.expand(to)).catch(() => false)) return false;
      await fs.rename(t, io.expand(to));
      return true;
    };

    /* macOS Save and Open panels through AppleScript. "" when cancelled. */
    const osa = async (script) => {
      const r = await io.run("/usr/bin/osascript", ["-e", script], { timeout: 600000 });
      return r.code === 0 ? r.stdout.trim() : "";
    };
    io.saveDialog = (defaultName) => io.platform !== "darwin" ? Promise.resolve("") :
      osa(`POSIX path of (choose file name with prompt "Save Sorta rules" default name ${JSON.stringify(defaultName)} default location (path to documents folder))`);
    io.openDialog = () => io.platform !== "darwin" ? Promise.resolve("") :
      osa('POSIX path of (choose file with prompt "Choose a Sorta rules file" of type {"public.json", "public.plain-text"})');

    /* Open at login: a LaunchAgent that opens the installed app. */
    io.loginPlistPath = () => io.home + "/Library/LaunchAgents/com.sorta.open-at-login.plist";
    io.appBundle = async () => {
      const dir = io.home + "/Applications/Claude Apps";
      if (await fs.exists(dir + "/Sorta.app").catch(() => false)) return dir + "/Sorta.app";
      try {
        const j = JSON.parse(await fs.readFile(io.home + "/Library/Application Support/Claude/artifact-apps-installed.json", "utf8"));
        const hit = (j.apps || []).find((a) => /^Sorta\b.*\.app$/.test(a.bundle || ""));
        if (hit && (await fs.exists(dir + "/" + hit.bundle).catch(() => false))) return dir + "/" + hit.bundle;
      } catch {}
      return "";
    };
    io.loginState = () => (desktop.host ? desktop.host.login.get() : fs.exists(io.loginPlistPath()).catch(() => false));
    io.setLogin = async (on) => {
      // the Mac app registers itself as a login item; the artifact needs a LaunchAgent
      if (desktop.host) return desktop.host.login.set(on);
      const plist = io.loginPlistPath();
      if (!on) { await fs.rm(plist, { force: true }); return true; }
      const app = await io.appBundle();
      if (!app) throw new Error("Sorta isn't installed in ~/Applications/Claude Apps yet. Install it from Claude first.");
      const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      await fs.mkdir(io.home + "/Library/LaunchAgents", { recursive: true });
      await fs.writeFile(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>com.sorta.open-at-login</string>
<key>ProgramArguments</key><array><string>/usr/bin/open</string><string>-g</string><string>${esc(app)}</string></array>
<key>RunAtLoad</key><true/>
</dict></plist>
`, "utf8");
      return true;
    };

    /* First page of a PDF (or an image) as a PNG, base64, for Claude to look at. */
    /* A PNG of an image or a PDF's first page, as base64 ("" if it can't be drawn). sips is a helper,
       so where helpers can't open files it draws from a copy in ~/.sorta. */
    io.previewPng = async (p) => {
      if (!io.tools.sips) return "";
      const abs = io.expand(p);
      const out = `${io.dataDir}/tmp/preview-${Date.now().toString(36)}-${peekSeq++}.png`;
      const draw = async (src) => {
        await io.run(io.tools.sips, ["-s", "format", "png", "-Z", "1400", src, "--out", out], { timeout: 30000 });
        return fs.exists(out).catch(() => false);
      };
      try {
        let ok = procs() && (await draw(abs).catch(() => false));
        if (!ok) ok = await peek(abs, await fs.stat(abs), draw).catch(() => false);
        return ok ? await fs.readFile(out, "base64") : "";
      } finally { await fs.rm(out, { force: true }).catch(() => {}); }
    };
    io.chooseFolder = async () => {
      if (io.platform !== "darwin") return "";
      const r = await io.run("/usr/bin/osascript", ["-e", 'POSIX path of (choose folder with prompt "Choose a folder for Sorta to watch")'], { timeout: 300000 });
      const p = r.stdout.trim().replace(/\/+$/, "");
      return p ? io.pretty(p) : "";
    };
    return io;
  }

  // ---------------------------------------------------------------- mock
  function MockIO() {
    const HOME = "/Users/you";
    const now = Date.now();
    const H = 3600e3;
    const dirs = new Map(); // abs dir -> Map(name -> node)
    const io = { mode: "demo", home: HOME, platform: "darwin", tools: {}, dataDir: HOME + "/.sorta" };

    const googleXml = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n<channel><title>Lumen Home</title>\n<item><g:id>LH-1042</g:id><g:title>Brass desk lamp</g:title><g:price>89.00 USD</g:price><g:availability>in_stock</g:availability></item>\n</channel></rss>`;
    const ymlXml = `<?xml version="1.0" encoding="UTF-8"?>\n<yml_catalog date="2026-11-28 09:00">\n<shop><name>Lumen Home</name><currencies><currency id="RUB" rate="1"/></currencies>\n<offers><offer id="1042" available="true"><price>7990</price><name>Настольная лампа</name></offer></offers></shop></yml_catalog>`;
    const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/</loc></url></urlset>`;
    const fbCsv = `id,title,description,availability,condition,price,link,image_link,brand\nLH-1042,Brass desk lamp,"Warm light, brass finish",in stock,new,89.00 USD,https://example.com/p/1042,https://example.com/i/1042.jpg,Lumen`;
    const tiktok = `sku_id\ttitle\tdescription\tavailability\tcondition\tprice\tlink\timage_link\tbrand\nLH-1042\tBrass desk lamp\tWarm light\tin stock\tnew\t89.00 USD\thttps://example.com/p/1042\thttps://example.com/i/1042.jpg\tLumen`;
    const bank = `Date,Description,Amount,Balance\n2026-11-01,Coffee Corner,-3.50,1204.10\n2026-11-02,Salary,2500.00,3704.10`;

    const seed = {
      "~/Downloads": [
        { name: "merchant_feed_nov.xml", size: 4.2e6, age: 2, content: googleXml, from: ["https://merchants.google.com/mc/products/feeds/download?id=1042"] },
        { name: "merchant_feed_full.xml.gz", size: 0.9e6, age: 8, content: googleXml, from: ["https://merchants.google.com/mc/products/feeds/download?id=7"] },
        { name: "catalog_export.csv.zip", size: 210e3, age: 11, content: fbCsv, archive: ["catalog_export.csv"] },
        { name: "ozon_products.xlsx", size: 380e3, age: 14, xlsx: ["id", "title", "description", "price", "link", "image_link", "availability"] },
        { name: "market_yml_export.xml", size: 1.8e6, age: 5, content: ymlXml },
        { name: "poster_final.psd", size: 96e6, age: 18 },
        { name: "UI_Mockups_Pack.zip", size: 240e6, age: 30, archive: ["UI Mockups/Phone.psd", "UI Mockups/Laptop.psd", "UI Mockups/License.txt"], from: ["https://elements.envato.com/download/ui-mockups"] },
        { name: "Zoom-6.2.dmg", size: 140e6, age: 24 * 40 },
        { name: "sitemap.xml", size: 22e3, age: 30, content: sitemap },
        { name: "catalog_meta.csv", size: 960e3, age: 7, content: fbCsv },
        { name: "tiktok_catalog.tsv", size: 640e3, age: 26, content: tiktok },
        { name: "statement_nov_2026.csv", size: 14e3, age: 50, content: bank },
        { name: "Glitch_Titles_Pack.zip", size: 312e6, age: 3, archive: ["Glitch Titles/", "Glitch Titles/Glitch_Titles.aep", "Glitch Titles/(Footage)/noise_01.mp4", "Glitch Titles/Help.pdf", "__MACOSX/Glitch Titles/._Glitch_Titles.aep"] },
        { name: "Lower_Thirds_v2.zip", size: 88e6, age: 20, archive: ["Lower Thirds/Lower_Thirds_CC2024.aepx", "Lower Thirds/Fonts.txt"] },
        { name: "photos_trip_backup.zip", size: 1.2e9, age: 70, archive: ["IMG_2041.HEIC", "IMG_2042.HEIC", "IMG_2043.HEIC"] },
        { name: "Figma-125.3.dmg", size: 210e6, age: 12 },
        { name: "invoice_INV-2041.pdf", size: 120e3, age: 9, content: "%PDF-1.7\n" },
        { name: "brief_v3.docx", size: 48e3, age: 15 },
        { name: "brief_v3 (1).docx", size: 48e3, age: 6, body: "brief_v3.docx" },
        { name: "Figma-125.3 (1).dmg", size: 210e6, age: 2, body: "Figma-125.3.dmg" },
        { name: "IMG_2077.HEIC", size: 2.9e6, age: 40 },
      ],
      "~/Desktop": [
        { name: "Screenshot 2026-11-27 at 14.02.11.png", size: 840e3, age: 22 },
        { name: "Снимок экрана 2026-11-28 в 09.15.40.png", size: 1.1e6, age: 4 },
        { name: "notes.txt", size: 2e3, age: 60, content: "call the printer" },
      ],
    };

    io.expand = (p) => { p = String(p || ""); return p === "~" ? HOME : p.startsWith("~/") ? HOME + p.slice(1) : p; };
    io.pretty = (abs) => (abs === HOME || abs.startsWith(HOME + "/") ? "~" + abs.slice(HOME.length) : abs);
    const parentOf = (abs) => abs.slice(0, abs.lastIndexOf("/")) || "/";
    const nameOf = (abs) => abs.slice(abs.lastIndexOf("/") + 1);
    const dir = (abs, make) => { if (!dirs.has(abs) && make) { dirs.set(abs, new Map()); if (abs !== "/" && abs !== HOME) { const par = dir(parentOf(abs), true); if (!par.has(nameOf(abs))) par.set(nameOf(abs), { name: nameOf(abs), dir: true, mtimeMs: Date.now() }); } } return dirs.get(abs); };
    const node = (abs) => dirs.get(parentOf(abs))?.get(nameOf(abs));
    const enoent = (p) => { const e = new Error("ENOENT: no such file or directory, " + p); return e; };

    dir(HOME, true);
    for (const [f, files] of Object.entries(seed)) {
      const d = dir(io.expand(f), true);
      for (const x of files) d.set(x.name, { name: x.name, size: Math.round(x.size), mtimeMs: now - x.age * H, content: x.content, archive: x.archive, xlsx: x.xlsx, from: x.from, body: x.body || x.name });
    }
    for (const f of ["~/Documents", "~/Pictures", "~/.Trash"]) dir(io.expand(f), true);

    io.init = async () => {};
    io.list = async (p) => {
      const d = dirs.get(io.expand(p));
      if (!d) throw enoent(p);
      return [...d.values()].map((n) => ({ name: n.name, isFile: !n.dir, isDirectory: !!n.dir, isSymbolicLink: false }));
    };
    io.stat = async (p) => {
      const abs = io.expand(p);
      if (dirs.has(abs)) return { size: 0, mtimeMs: now, birthtimeMs: now, isFile: false, isDirectory: true, isSymbolicLink: false };
      const n = node(abs);
      if (!n) throw enoent(p);
      return { size: n.size || 0, mtimeMs: n.mtimeMs, birthtimeMs: n.mtimeMs, isFile: !n.dir, isDirectory: !!n.dir, isSymbolicLink: false };
    };
    io.exists = async (p) => { const abs = io.expand(p); return dirs.has(abs) || !!node(abs); };
    io.mkdirp = async (p) => { dir(io.expand(p), true); };
    io.realpath = async (p) => { const abs = io.expand(p); if (!dirs.has(abs) && !node(abs)) throw enoent(p); return abs; };
    io.rename = async (a, b) => {
      a = io.expand(a); b = io.expand(b);
      const n = node(a);
      if (!n) throw enoent(a);
      const to = dirs.get(parentOf(b));
      if (!to) throw enoent(b);
      dirs.get(parentOf(a)).delete(nameOf(a));
      to.set(nameOf(b), { ...n, name: nameOf(b) });
    };
    io.copy = async (a, b) => {
      a = io.expand(a); b = io.expand(b);
      const n = node(a);
      if (!n) throw enoent(a);
      dirs.get(parentOf(b)).set(nameOf(b), { ...n, name: nameOf(b) });
    };
    io.trash = async (p) => {
      const abs = io.expand(p); const n = node(abs);
      if (!n) throw enoent(p);
      dirs.get(parentOf(abs)).delete(nameOf(abs));
      dirs.get(HOME + "/.Trash").set(n.name, n);
    };
    io.remove = async (p) => { const abs = io.expand(p); dirs.get(parentOf(abs))?.delete(nameOf(abs)); };
    io.untrash = async (name, to) => {
      const t = dirs.get(HOME + "/.Trash"); const n = t.get(name);
      if (!n || (await io.exists(to))) return false;
      t.delete(name); dirs.get(parentOf(io.expand(to))).set(nameOf(io.expand(to)), { ...n, name: nameOf(io.expand(to)) });
      return true;
    };
    io.unpack = async (archive, destDir) => {
      const n = node(io.expand(archive)); const d = dir(io.expand(destDir), true);
      for (const e of (n && n.archive) || []) if (!e.endsWith("/")) d.set(nameOf("/" + e), { name: nameOf("/" + e), size: 1000, mtimeMs: Date.now() });
    };
    io.reveal = async () => {};
    io.open = async () => {};
    io.readHead = async (p, n = E.HEAD_BYTES) => (node(io.expand(p))?.content || "").slice(0, n);
    io.listArchive = async (p) => node(io.expand(p))?.archive || [];
    io.xlsxHeader = async (p) => node(io.expand(p))?.xlsx || [];
    io.whereFrom = async (p) => node(io.expand(p))?.from || [];
    // the demo's files have no bytes: copies of the same download share a stand-in
    io.readBytes = async (p) => { const n = node(io.expand(p)); if (!n) throw enoent(p); return new TextEncoder().encode(`${n.body || n.name}|${n.size}|${n.content || ""}`); };
    io.previewPng = async () => "";
    io.chooseFolder = async () => "";
    io.notify = async () => {};

    const arrivals = [
      { name: "merchant_feed_dec.xml", size: 4.4e6, content: googleXml, from: ["https://merchants.google.com/mc/products/feeds/download?id=1043"] },
      { name: "Brand_Kit_2026.zip", size: 64e6, archive: ["Brand Kit/Logo.psd", "Brand Kit/Colors.pdf"] },
      { name: "invoice_dec.pdf", size: 90e3 },
      { name: "Neon_Logo_Reveal.zip", size: 140e6, archive: ["Neon Logo Reveal/Neon_Logo.aep", "Neon Logo Reveal/Read me.txt"] },
      { name: "yml_full_2026-12-01.xml", size: 2.2e6, content: ymlXml },
      { name: "catalog_tiktok_dec.csv", size: 720e3, content: tiktok.replace(/\t/g, ",") },
      { name: "Slack-4.41.dmg", size: 180e6 },
      { name: "receipts_dec.csv", size: 6e3, content: bank },
    ];
    let arrival = 0;
    /* Demo: a file "finishes downloading" into ~/Downloads. */
    io.simulateArrival = () => {
      const x = arrivals[arrival++ % arrivals.length];
      const d = dirs.get(io.expand("~/Downloads"));
      let name = x.name, i = 2;
      while (d.has(name)) name = E.baseOf(x.name) + " (" + i++ + ")." + E.extOf(x.name);
      d.set(name, { name, size: x.size, mtimeMs: Date.now() - 5000, content: x.content, archive: x.archive, from: x.from, body: x.name });
      return name;
    };
    return io;
  }

  root.SortaIO = { DesktopIO, MockIO, semaphore, Blobs };
})(typeof globalThis !== "undefined" ? globalThis : this);
