/* Sorta rule engine: rule schema, validation, matching, destinations.
   Pure logic — no DOM, no platform calls. File contents arrive through a
   "facts" object whose loaders (head, archive) the I/O layer provides. */
(function (root) {
  "use strict";

  const HEAD_BYTES = 262144; // how much of a file content checks read
  const MAX_DEPTH = 3;

  const KINDS = {
    image: ["png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "tif", "tiff", "bmp", "svg", "avif", "raw", "cr2", "cr3", "nef", "arw", "dng"],
    video: ["mp4", "mov", "m4v", "avi", "mkv", "webm", "wmv", "flv", "mpg", "mpeg", "3gp"],
    audio: ["mp3", "wav", "aac", "m4a", "flac", "ogg", "aif", "aiff", "opus", "wma"],
    document: ["pdf", "doc", "docx", "pages", "rtf", "odt", "txt", "md", "epub"],
    spreadsheet: ["xls", "xlsx", "numbers", "ods", "csv", "tsv"],
    presentation: ["ppt", "pptx", "key", "odp"],
    archive: ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz"],
    installer: ["dmg", "pkg", "exe", "msi", "appimage", "deb", "rpm"],
    code: ["js", "ts", "py", "rb", "go", "rs", "java", "c", "cpp", "h", "cs", "php", "swift", "kt", "sh", "json", "yml", "yaml", "xml", "html", "css", "sql"],
    font: ["ttf", "otf", "woff", "woff2"],
    design: ["psd", "ai", "fig", "sketch", "xd", "indd", "aep", "aepx", "prproj", "blend"],
  };

  // cost orders checks inside a group: cheap metadata first, Claude last
  // who answers "ai" checks, as the sentences name it: Claude, or "AI" for other providers (Mac app)
  let AI_NAME = "Claude";
  const LEAF = {
    kind: { cost: 0, title: "File kind" },
    ext: { cost: 0, title: "Extension" },
    name: { cost: 0, title: "Name" },
    size: { cost: 0, title: "Size" },
    age: { cost: 0, title: "Age" },
    source: { cost: 1, title: "Downloaded from" },
    text: { cost: 1, title: "Text inside" },
    xml: { cost: 1, title: "XML structure" },
    columns: { cost: 1, title: "Table columns" },
    archive: { cost: 2, title: "Inside an archive" },
    dupe: { cost: 2, title: "Exact copy" },
    ai: { cost: 3, get title() { return AI_NAME + " decides"; } },
  };
  const GROUPS = ["any", "all"];
  const NAME_OPS = ["contains", "starts", "ends", "glob", "regex"];
  const ARCHIVE_RE = /\.(zip|7z|rar|tar|tgz|tbz2?|txz|tar\.gz|tar\.bz2|tar\.xz)$/i;
  const PARTIAL_RE = /\.(crdownload|download|part|partial|opdownload|tmp)$/i;

  // ---------- small helpers ----------
  const str = (v, max = 200) => (typeof v === "string" ? v : v == null ? "" : String(v)).trim().slice(0, max);
  const uniq = (a) => [...new Set(a)];
  const list = (v) => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]);
  let idSeq = 0;
  const newId = (p = "r") => p + "_" + Date.now().toString(36) + (idSeq++).toString(36) + Math.random().toString(36).slice(2, 6);

  function extOf(name) {
    const m = /\.([^.\/\\]+)$/.exec(name || "");
    return m ? m[1].toLowerCase() : "";
  }
  function baseOf(name) {
    const e = extOf(name);
    return e ? name.slice(0, -(e.length + 1)) : name;
  }
  function kindOf(name) {
    const e = extOf(name);
    for (const k in KINDS) if (KINDS[k].includes(e)) return k;
    return "";
  }
  function isArchiveName(name) { return ARCHIVE_RE.test(name || ""); }
  function isPartialName(name) { return PARTIAL_RE.test(name || ""); }
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }

  // ---------- paths ----------
  function normalizeFolder(p) {
    let s = str(p, 400).replace(/\\/g, "/");
    if (!s) return "~/Downloads";
    if (/^(downloads|desktop|documents|pictures|movies|music)$/i.test(s)) s = "~/" + s[0].toUpperCase() + s.slice(1).toLowerCase();
    if (!/^(~\/|\/|~$|[a-zA-Z]:\/)/.test(s)) s = "~/" + s.replace(/^\.?\//, "");
    s = s.replace(/\/+$/, "");
    return s || "~";
  }

  function sanitizeSegment(x) {
    const s = String(x).replace(/[\u0000-\u001f:*?"<>|]/g, "").trim().replace(/[. ]+$/, "");
    if (!s || s === "." || s === "..") throw new Error("A folder name in the destination is empty or not allowed.");
    return s.slice(0, 120);
  }

  /* Destination as a path relative to the watched folder. Absolute paths are
     accepted only when they point inside that folder; anything that would
     leave it ("..", another folder, "~") is refused. */
  function safeRel(to, folder) {
    let s = str(to, 400).replace(/\\/g, "/");
    if (!s) throw new Error("Choose a subfolder to put the files in, like feeds.");
    const f = folder ? normalizeFolder(folder) : "";
    if (f && (s === f || s.startsWith(f + "/"))) s = s.slice(f.length);
    else if (/^(~|\/|[a-zA-Z]:\/)/.test(s)) throw new Error("The destination must be a subfolder of the watched folder, like ./feeds.");
    const parts = s.split("/").filter((x) => x && x !== ".");
    if (!parts.length) throw new Error("Choose a subfolder, not the watched folder itself.");
    if (parts.some((x) => x === "..")) throw new Error("The destination can't go above the watched folder.");
    return parts.map(sanitizeSegment).join("/");
  }

  function joinPath(a, b) { return a.replace(/\/+$/, "") + "/" + b.replace(/^\/+/, ""); }

  function isInside(childReal, parentReal) {
    const p = parentReal.replace(/\/+$/, "");
    return childReal.startsWith(p + "/") && childReal.length > p.length + 1;
  }

  function sanitizeFileName(n) {
    const s = String(n).replace(/[\u0000-\u001f\/\\:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "");
    return s.slice(0, 180);
  }

  // ---------- templates ----------
  const TOKENS = ["name", "ext", "date", "year", "month", "day", "source", "category", "title"];
  function tokenValues(facts) {
    const d = new Date(facts.mtimeMs || Date.now());
    const pad = (n) => String(n).padStart(2, "0");
    const y = String(d.getFullYear()), m = pad(d.getMonth() + 1), dd = pad(d.getDate());
    return { name: baseOf(facts.name), ext: extOf(facts.name), date: `${y}-${m}-${dd}`, year: y, month: m, day: dd };
  }
  function cleanValue(v) {
    return String(v == null ? "" : v).replace(/[\u0000-\u001f\/\\:*?"<>|]/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "").slice(0, 60);
  }
  /* {token} -> value. Tokens the rule defines but couldn't fill become "unknown". */
  function fillTemplate(tpl, facts, extra) {
    const v = { ...tokenValues(facts), ...(extra || {}) };
    return String(tpl || "").replace(/\{(\w+)\}/g, (all, k) => (k in v ? (v[k] || "unknown") : all));
  }
  function templateTokens(rule) {
    const a = rule.action || {};
    return uniq((String(a.to || "") + " " + String(a.rename || "")).match(/\{(\w+)\}/g) || []).map((t) => t.slice(1, -1));
  }
  function hostOf(url) { const m = /^[a-z]+:\/\/([^\/?#:]+)/i.exec(String(url || "")); return m ? m[1].toLowerCase().replace(/^www\./, "") : ""; }

  /* A name Claude gives a file: what it is, from whom, when. Longer than other values, no extension. */
  function cleanTitle(v, ext) {
    let t = String(v == null ? "" : v).replace(/[\u0000-\u001f\/\\:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
    if (ext && t.toLowerCase().endsWith("." + ext.toLowerCase())) t = t.slice(0, -ext.length - 1);
    return t.replace(/^[. ]+|[. ]+$/g, "").slice(0, 90).trim();
  }
  const titleKey = (rule) => "title:" + rule.id;
  const needsTitle = (rule) => templateTokens(rule).includes("title");

  /* Values for the rule's own tokens: {source}, {category} (Claude's pick, passed in as known.category),
     {title} (Claude's name for the file; the old name until there is one) and the action's fields
     (read from the name or the text). */
  async function tokenExtras(rule, F, known) {
    const out = {};
    if (known && known.category) out.category = cleanValue(known.category);
    if (templateTokens(rule).includes("title")) out.title = cleanTitle(known && known.title, F.ext) || baseOf(F.name);
    const used = templateTokens(rule);
    if (used.includes("source") && F.source) out.source = cleanValue(hostOf((await F.source())[0]));
    for (const f of rule.action.fields || []) {
      if (!used.includes(f.name)) continue;
      let src = f.from === "text" ? await F.head() : F.name;
      let m = null;
      try { m = new RegExp(f.pattern, "i").exec(src || ""); } catch {}
      out[f.name] = cleanValue(m ? (m[1] != null ? m[1] : m[0]) : "");
    }
    return out;
  }

  /* Where a file would go: {dir (relative), fileName}, or {trash: true}. */
  function plan(rule, facts, extra) {
    if (rule.action.op === "trash") return { trash: true, dir: "", fileName: facts.name };
    const rel = safeRel(fillTemplate(rule.action.to, facts, extra), rule.folder);
    let fileName = facts.name;
    if (rule.action.rename) {
      const base = sanitizeFileName(fillTemplate(rule.action.rename, facts, extra));
      const e = extOf(facts.name);
      if (base) fileName = e ? base + "." + e : base;
    }
    return { dir: rel, fileName };
  }

  // ---------- normalization ----------
  function normValues(v, max = 40) {
    return uniq(list(v).map((x) => str(x, 200)).filter(Boolean)).slice(0, max);
  }
  function normExts(v) {
    return uniq(
      list(v)
        .flatMap((x) => String(x).split(/[\s,;]+/))
        .map((x) => x.trim().toLowerCase().replace(/^\*?\.+/, ""))
        .filter((x) => /^[a-z0-9][a-z0-9._-]{0,15}$/.test(x))
    ).slice(0, 40);
  }

  function normalizeNode(raw, dropped, depth = 0) {
    if (!raw || typeof raw !== "object") { dropped.push("A condition that wasn't readable"); return null; }
    const type = str(raw.type, 20).toLowerCase();
    const out = { type };
    if (raw.not === true) out.not = true;
    const label = str(raw.label, 70);
    if (label) out.label = label;

    if (GROUPS.includes(type)) {
      if (depth >= MAX_DEPTH) { dropped.push("A group nested too deeply"); return null; }
      out.items = list(raw.items).map((n) => normalizeNode(n, dropped, depth + 1)).filter(Boolean);
      if (!out.items.length) { dropped.push(`An empty "${type}" group`); return null; }
      return out;
    }
    switch (type) {
      case "ext": {
        out.values = normExts(raw.values ?? raw.value);
        if (!out.values.length) return drop("an extension check with no extensions");
        return out;
      }
      case "kind": {
        out.values = normValues(raw.values ?? raw.value).map((x) => x.toLowerCase()).filter((x) => x in KINDS);
        if (!out.values.length) return drop("a file kind Sorta doesn't know");
        return out;
      }
      case "name": {
        out.op = NAME_OPS.includes(raw.op) ? raw.op : "contains";
        out.value = str(raw.value ?? list(raw.values)[0], 200);
        if (!out.value) return drop("a name check with nothing to look for");
        if (out.op === "regex" && !validRegex(out.value)) return drop(`the pattern /${out.value}/`);
        return out;
      }
      case "size": {
        out.op = raw.op === "lt" ? "lt" : "gt";
        out.mb = Number(raw.mb);
        if (!(out.mb > 0)) return drop("a size check without a size");
        out.mb = Math.round(out.mb * 100) / 100;
        return out;
      }
      case "age": {
        out.op = raw.op === "lt" ? "lt" : "gt";
        out.days = Number(raw.days);
        if (!(out.days > 0)) return drop("an age check without a number of days");
        out.days = Math.round(out.days * 10) / 10;
        return out;
      }
      case "source": {
        out.values = normValues(raw.values ?? raw.value, 20).map((x) => x.toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, ""));
        if (!out.values.length) return drop("a download-source check with no site");
        return out;
      }
      case "text": {
        out.op = raw.op === "regex" ? "regex" : "contains";
        out.values = normValues(raw.values ?? raw.value, 20);
        if (out.op === "regex") out.values = out.values.filter(validRegex);
        if (!out.values.length) return drop("a text check with nothing to look for");
        return out;
      }
      case "xml": {
        out.root = normValues(raw.root, 20).map((x) => x.replace(/^<|>$/g, "").replace(/^.*:/, ""));
        out.ns = normValues(raw.ns ?? raw.namespace, 20);
        if (!out.root.length && !out.ns.length) return drop("an XML check with no root element or namespace");
        return out;
      }
      case "columns": {
        out.columns = normValues(raw.columns, 60).map((x) => x.toLowerCase().replace(/^g:/, ""));
        if (!out.columns.length) return drop("a column check with no columns");
        const min = Math.round(Number(raw.min));
        out.min = min > 0 ? Math.min(min, out.columns.length) : out.columns.length;
        return out;
      }
      case "archive": {
        out.ext = normExts(raw.ext ?? raw.values);
        out.name = str(raw.name, 120);
        if (!out.ext.length && !out.name) return drop("an archive check with nothing to look for");
        return out;
      }
      case "dupe": return out;
      case "ai": {
        out.question = str(raw.question ?? raw.value, 300);
        if (!out.question) return drop("a Claude check with no question");
        return out;
      }
      default:
        return drop(`a condition of type "${type || "?"}"`);
    }
    function drop(what) { dropped.push(what[0].toUpperCase() + what.slice(1)); return null; }
  }

  function validRegex(s) { try { new RegExp(s, "i"); return true; } catch { return false; } }

  /* Returns {rule, dropped[], error}. `error` means the rule can't be used. */
  function normalizeRule(raw, opts = {}) {
    const dropped = [];
    raw = raw && typeof raw === "object" ? raw : {};
    const folder = normalizeFolder(raw.folder || opts.folder);
    const a = raw.action && typeof raw.action === "object" ? raw.action : {};
    const op = a.op === "copy" ? "copy" : a.op === "trash" ? "trash" : "move";
    const rule = {
      id: str(raw.id, 60) || newId(),
      name: str(raw.name, 60),
      on: raw.on === true,
      scope: raw.scope === "all" ? "all" : "new", // "new": only files that arrive; "all": files already there too
      folder,
      when: list(raw.when).map((n) => normalizeNode(n, dropped)).filter(Boolean),
      action: {
        op,
        to: op === "trash" ? "" : str(a.to, 300),
        rename: op === "trash" ? "" : str(a.rename, 160),
        mkdir: a.mkdir !== false,                                           // create the destination folder if missing
        onConflict: ["replace", "skip"].includes(a.onConflict) ? a.onConflict : "keep", // name taken: keep both / replace / skip
        unzip: op !== "trash" && a.unzip === true,                         // unpack archives after moving
        trashArchive: op !== "trash" && a.unzip === true && a.trashArchive === true,
        fields: normFields(a.fields, dropped),
        classify: op === "trash" ? null : normClassify(a.classify, dropped), // Claude picks a subfolder per file
      },
      sorted: Number(raw.sorted) > 0 ? Math.floor(raw.sorted) : 0,
      createdAt: Number(raw.createdAt) || Date.now(),
    };
    if (raw.prompt) rule.prompt = str(raw.prompt, 1200);
    // one line for the rules list: Claude's, kept with the rule it described, or the person's own
    const summary = str(raw.summary, 100).replace(/\s+/g, " ").replace(/\.$/, "");
    if (summary) rule.summary = summary;
    if (summary && raw.summaryKey) rule.summaryKey = str(raw.summaryKey, 40);
    if (summary && raw.summaryManual === true) rule.summaryManual = true;
    if (raw.source) rule.source = str(raw.source, 20);
    let error = "";
    // a rule where Claude picks the subfolder puts each file in to/{category}
    if (rule.action.classify && !/\{category\}/.test(rule.action.to)) rule.action.to = rule.action.to ? rule.action.to.replace(/\/+$/, "") + "/{category}" : "{category}";
    if (op !== "trash") { try { rule.action.to = safeRel(rule.action.to, folder); } catch (e) { error = e.message; } }
    if (rule.action.rename && /[\/\\]/.test(rule.action.rename)) { rule.action.rename = rule.action.rename.replace(/[\/\\]/g, "-"); }
    if (!rule.name) rule.name = defaultName(rule);
    if (!rule.when.length && !error) error = "Add at least one condition so the rule doesn't catch every file.";
    return { rule, dropped, error };
  }

  function defaultName(rule) {
    if (rule.action.op === "trash") return "Clean up";
    const to = (rule.action.to || "").split("/")[0].replace(/\{.*?\}/g, "").replace(/[_-]+/g, " ").trim();
    return to ? to[0].toUpperCase() + to.slice(1) : "New rule";
  }

  /* Claude sorts matching files into subfolders: {categories: [{name, hint}], other, grow}.
     Each file goes to the one category that fits; "other" when none does, unless grow lets
     Claude name a new category (which is then added to the list). */
  function normClassify(v, dropped) {
    if (!v || typeof v !== "object") return null;
    const seen = new Set(), categories = [];
    for (const c of list(v.categories).slice(0, 30)) {
      const name = cleanValue(typeof c === "string" ? c : c && c.name).slice(0, 40);
      const k = name.toLowerCase().replace(/s$/, "");
      if (!name || name === "unknown" || seen.has(k)) continue;
      seen.add(k);
      categories.push({ name, hint: str(c && typeof c === "object" ? c.hint : "", 160) });
    }
    const grow = v.grow === true || !categories.length; // no list: Claude names the subfolders itself
    let other = cleanValue(v.other).slice(0, 40);
    if (!other || other === "unknown") other = "other";
    return { categories, other, grow };
  }
  const catKey = (rule) => "cat:" + rule.id;
  /* Claude's answer -> the folder name to use */
  // "Invoice" and "invoices" are the same subfolder
  const catNorm = (x) => String(x || "").toLowerCase().trim().replace(/s$/, "");
  function pickCategory(rule, answer) {
    const c = rule.action.classify;
    if (!c) return "";
    const want = cleanValue(answer);
    const hit = c.categories.find((x) => catNorm(x.name) === catNorm(want));
    if (hit) return hit.name;
    if (c.grow && want && want !== "unknown" && catNorm(want) !== catNorm(c.other)) return want.slice(0, 40);
    return c.other;
  }

  /* Values a rule reads out of a file to use in names: {name, from: "name"|"text", pattern} */
  function normFields(v, dropped) {
    const out = [];
    for (const f of list(v).slice(0, 6)) {
      if (!f || typeof f !== "object") continue;
      const name = str(f.name, 20).toLowerCase().replace(/[^a-z0-9_]/g, "");
      const pattern = str(f.pattern, 300);
      if (!name && !pattern) continue;
      if (!/^[a-z][a-z0-9_]*$/.test(name) || TOKENS.includes(name)) { dropped.push(`A value named “${f.name || "?"}” (use a short lowercase word that isn't a built-in token)`); continue; }
      if (!pattern || !validRegex(pattern)) { dropped.push(`The pattern for {${name}}`); continue; }
      out.push({ name, from: f.from === "text" ? "text" : "name", pattern });
    }
    return out;
  }

  /* First row of an .xlsx: sheet XML plus shared strings -> lowercase column names. */
  function decodeXml(s) {
    return String(s).replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
      const map = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
      if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return map[e.toLowerCase()] || m;
    });
  }
  function parseXlsxHeader(sheetXml, sharedXml) {
    const row = /<row\b[^>]*>([\s\S]*?)<\/row>/i.exec(sheetXml || "");
    if (!row) return [];
    const shared = [];
    const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
    let m;
    while ((m = siRe.exec(sharedXml || "")) && shared.length < 5000) {
      let t = "", tm; const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
      while ((tm = tRe.exec(m[1]))) t += tm[1];
      shared.push(decodeXml(t));
    }
    const cols = [];
    const cRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi;
    while ((m = cRe.exec(row[1]))) {
      const attrs = m[1] || "", body = m[2] || "";
      const type = (/\bt="([^"]+)"/.exec(attrs) || [])[1] || "";
      let val = "";
      if (type === "s") { const v = /<v>([\s\S]*?)<\/v>/.exec(body); val = v ? shared[Number(v[1])] || "" : ""; }
      else if (type === "inlineStr") { let tm; const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi; while ((tm = tRe.exec(body))) val += decodeXml(tm[1]); }
      else { const v = /<v>([\s\S]*?)<\/v>/.exec(body); val = v ? decodeXml(v[1]) : ""; }
      cols.push(val.trim().toLowerCase().replace(/\s+/g, " "));
    }
    return cols.filter(Boolean);
  }

  // ---------- content parsing ----------
  function looksText(head) {
    if (!head) return false;
    const s = head.slice(0, 2000);
    let bad = 0;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c === 0 || c === 0xfffd || (c < 9)) bad++; }
    return bad / Math.max(1, s.length) < 0.02;
  }

  function parseXmlHead(text) {
    const out = { root: "", ns: [] };
    if (!text) return out;
    let s = text.slice(0, 65536).replace(/^\uFEFF/, "");
    let i = 0;
    const n = s.length;
    while (i < n) {
      while (i < n && /\s/.test(s[i])) i++;
      if (s.startsWith("<?", i)) { const j = s.indexOf("?>", i); if (j < 0) return out; i = j + 2; continue; }
      if (s.startsWith("<!--", i)) { const j = s.indexOf("-->", i); if (j < 0) return out; i = j + 3; continue; }
      if (s.startsWith("<!", i)) {
        const br = s.indexOf("[", i), gt = s.indexOf(">", i);
        if (br > -1 && br < gt) { const j = s.indexOf("]>", br); if (j < 0) return out; i = j + 2; }
        else { if (gt < 0) return out; i = gt + 1; }
        continue;
      }
      if (s[i] === "<") {
        const m = /^<([A-Za-z_][\w.\-]*(?::[A-Za-z_][\w.\-]*)?)/.exec(s.slice(i, i + 200));
        if (m) out.root = m[1].replace(/^.*:/, "").toLowerCase();
      }
      break;
    }
    if (!out.root) return out;
    const re = /xmlns(?::[\w.\-]+)?\s*=\s*["']([^"']+)["']/g;
    let m;
    while ((m = re.exec(s))) out.ns.push(m[1].toLowerCase());
    out.ns = uniq(out.ns);
    return out;
  }

  function parseHeader(text) {
    if (!text) return [];
    let s = text.replace(/^\uFEFF/, "");
    const nl = s.indexOf("\n");
    let line = (nl < 0 ? s : s.slice(0, nl)).replace(/\r$/, "");
    if (!line || /^\s*[<{\[]/.test(line) || line.length > 20000) return [];
    const cands = ["\t", ",", ";", "|"];
    let best = ",", bestN = 0;
    for (const d of cands) { const k = countOutsideQuotes(line, d); if (k > bestN) { bestN = k; best = d; } }
    if (!bestN) return [];
    return splitLine(line, best).map((c) => c.trim().replace(/^"(.*)"$/, "$1").trim().toLowerCase().replace(/\s+/g, " "));
  }
  function countOutsideQuotes(line, d) {
    let q = false, k = 0;
    for (const ch of line) { if (ch === '"') q = !q; else if (ch === d && !q) k++; }
    return k;
  }
  function splitLine(line, d) {
    const out = []; let cur = "", q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
      else if (ch === d && !q) { out.push(cur); cur = ""; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  }

  // ---------- facts ----------
  /* entry: {name, size, mtimeMs}; loaders: {head(path) -> Promise<string>, archive(path) -> Promise<string[]>} */
  function makeFacts(folderAbs, entry, loaders) {
    const path = joinPath(folderAbs, entry.name);
    let headP = null, archP = null, srcP = null, dupP = null, xml = null, cols = null;
    // a file that can't be read counts as "doesn't fit", but the app hears about it
    const failed = (e) => { if (loaders.onError) loaders.onError(entry.name, e); };
    return {
      path,
      name: entry.name,
      ext: extOf(entry.name),
      kind: kindOf(entry.name),
      size: entry.size || 0,
      mtimeMs: entry.mtimeMs || 0,
      addedMs: entry.birthtimeMs || entry.mtimeMs || 0,
      head() { return (headP = headP || Promise.resolve().then(() => loaders.head(path)).then((t) => t || "", (e) => { failed(e); return ""; })); },
      source() {
        return (srcP = srcP || (loaders.source ? Promise.resolve(loaders.source(path)).then((a) => (Array.isArray(a) ? a.filter((x) => typeof x === "string") : []), () => []) : Promise.resolve([])));
      },
      // the name of an earlier file in the same folder with exactly the same bytes, or ""
      dupe() {
        return (dupP = dupP || (loaders.dupe ? Promise.resolve().then(() => loaders.dupe(path, entry)).then((x) => x || "", (e) => { failed(e); return ""; }) : Promise.resolve("")));
      },
      archive() {
        if (!isArchiveName(entry.name)) return Promise.resolve([]);
        return (archP = archP || Promise.resolve().then(() => loaders.archive(path)).then(
          (a) => (a || []).filter((e) => e && !/(^|\/)__MACOSX\//.test(e) && !/(^|\/)\.DS_Store$/.test(e)),
          (e) => { failed(e); return []; }
        ));
      },
      async xml() { return (xml = xml || parseXmlHead(await this.head())); },
      async columns() {
        if (cols) return cols;
        if (/^(xlsx|xlsm)$/.test(extOf(entry.name)) && loaders.xlsx) {
          try { cols = (await loaders.xlsx(path)) || []; } catch (e) { failed(e); cols = []; }
          return cols;
        }
        return (cols = parseHeader(await this.head()));
      },
    };
  }

  // ---------- matching ----------
  function nodeCost(n) {
    if (GROUPS.includes(n.type)) return Math.max(0, ...n.items.map(nodeCost));
    return (LEAF[n.type] || { cost: 9 }).cost;
  }
  function aiKey(question) { return "q" + hashStr(question.trim().toLowerCase()); }

  function globToRegex(g) {
    const esc = g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    return new RegExp("^" + esc + "$", "i");
  }

  async function evalLeaf(n, F, ai) {
    switch (n.type) {
      case "ext": { const nm = F.name.toLowerCase(); return n.values.some((v) => nm.endsWith("." + v)); }
      case "kind": return n.values.some((k) => (KINDS[k] || []).includes(F.ext));
      case "name": {
        const nm = F.name.toLowerCase(), v = n.value.toLowerCase();
        if (n.op === "starts") return nm.startsWith(v);
        if (n.op === "ends") return nm.endsWith(v) || baseOf(nm).endsWith(v);
        if (n.op === "glob") return globToRegex(n.value).test(F.name);
        if (n.op === "regex") { try { return new RegExp(n.value, "i").test(F.name); } catch { return false; } }
        return nm.includes(v);
      }
      case "size": { const b = n.mb * 1048576; return n.op === "lt" ? F.size < b : F.size > b; }
      case "age": {
        const days = (Date.now() - (F.addedMs || F.mtimeMs || Date.now())) / 864e5;
        return n.op === "lt" ? days < n.days : days > n.days;
      }
      case "source": {
        const urls = (await F.source()).map((u) => u.toLowerCase());
        return n.values.some((v) => urls.some((u) => u.includes(v)));
      }
      case "text": {
        const h = await F.head();
        if (!h) return false;
        if (n.op === "regex") return n.values.some((v) => { try { return new RegExp(v, "i").test(h); } catch { return false; } });
        const low = h.toLowerCase();
        return n.values.some((v) => low.includes(v.toLowerCase()));
      }
      case "xml": {
        const x = await F.xml();
        if (!x.root) return false;
        const rootOk = !n.root.length || n.root.some((r) => r.toLowerCase() === x.root);
        const nsOk = !n.ns.length || n.ns.some((u) => { const k = stripScheme(u); return x.ns.some((have) => stripScheme(have) === k); });
        return rootOk && nsOk;
      }
      case "columns": {
        const cols = await F.columns();
        if (!cols.length) return false;
        const have = new Set(cols.map((c) => c.replace(/^g:/, "")));
        const hit = n.columns.filter((c) => have.has(c)).length;
        return hit >= n.min;
      }
      case "archive": {
        if (!isArchiveName(F.name)) return false;
        const entries = await F.archive();
        return entries.some((e) => {
          const low = e.toLowerCase().replace(/\/+$/, "");
          const extOk = !n.ext.length || n.ext.some((x) => low.endsWith("." + x));
          const nameOk = !n.name || low.includes(n.name.toLowerCase());
          return extOk && nameOk;
        });
      }
      case "dupe": return !!(await F.dupe());
      case "ai": {
        const k = aiKey(n.question);
        return ai && k in ai ? !!ai[k] : null;
      }
    }
    return false;
  }
  function stripScheme(u) { return String(u).toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, ""); }

  /* Three-valued: true, false, or null (needs Claude). trace maps node -> value. */
  async function evalNode(n, F, ai, trace) {
    let v;
    if (GROUPS.includes(n.type)) {
      const items = [...n.items].sort((a, b) => nodeCost(a) - nodeCost(b));
      let unknown = false;
      if (n.type === "all") {
        v = true;
        for (const it of items) { const r = await evalNode(it, F, ai, trace); if (r === false) { v = false; break; } if (r === null) unknown = true; }
        if (v === true && unknown) v = null;
      } else {
        v = false;
        for (const it of items) { const r = await evalNode(it, F, ai, trace); if (r === true) { v = true; break; } if (r === null) unknown = true; }
        if (v === false && unknown) v = null;
      }
    } else {
      v = await evalLeaf(n, F, ai);
    }
    if (n.not && v !== null) v = !v;
    trace.set(n, v);
    return v;
  }

  /* -> {result: true|false|null, trace: Map, matched, category}. matched is the conditions alone;
     a rule where Claude picks the subfolder stays null (waiting) until Claude has picked one. */
  async function evaluate(rule, F, ai) {
    const trace = new Map();
    const matched = await evalNode({ type: "all", items: rule.when }, F, ai || null, trace);
    let result = matched, category = "";
    if (matched === true && rule.action && rule.action.classify) {
      const a = ai ? ai[catKey(rule)] : undefined;
      if (a == null) result = null;
      // the app stores {name} once it has settled the pick (its subfolder memory knows names this rule's list doesn't)
      else if (typeof a === "object") { const n = cleanValue(a.name); category = n && n !== "unknown" ? n : rule.action.classify.other; }
      else category = pickCategory(rule, a);
    }
    let title = "";
    if (matched === true && rule.action && needsTitle(rule)) {
      const t = ai ? ai[titleKey(rule)] : undefined;
      if (t == null) result = null;
      else title = cleanTitle(typeof t === "object" ? t.name : t, F.ext);
    }
    return { result, trace, matched, category, title };
  }

  function aiQuestions(rule) {
    const out = [];
    (function walk(nodes) { for (const n of nodes) { if (n.type === "ai") out.push(n.question); else if (n.items) walk(n.items); } })(rule.when);
    return uniq(out);
  }
  function usesContent(rule) {
    let c = 0;
    (function walk(nodes) { for (const n of nodes) { if (n.items) walk(n.items); else c = Math.max(c, LEAF[n.type]?.cost || 0); } })(rule.when);
    return c;
  }

  // ---------- describing ----------
  function orList(a, wrap = (x) => x) {
    const w = a.map(wrap);
    if (w.length <= 1) return w.join("");
    return w.slice(0, -1).join(", ") + " or " + w[w.length - 1];
  }
  function andList(a) {
    if (a.length <= 1) return a.join("");
    return a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
  }
  function shortUrl(u) { return String(u).replace(/^https?:\/\//, "").replace(/\/+$/, ""); }

  /* Plain-language text for one leaf: {text, detail} */
  function describeLeaf(n) {
    const neg = !!n.not;
    switch (n.type) {
      case "ext": return { text: (neg ? "doesn't end in " : "ends in ") + orList(n.values, (x) => "." + x) };
      case "kind": return { text: (neg ? "isn't " : "is ") + orList(n.values, (k) => (/^[aeiou]/.test(k) ? "an " : "a ") + k) };
      case "name": {
        const v = n.op === "regex" ? "/" + n.value + "/" : `“${n.value}”`;
        const pos = { contains: "contains", starts: "starts with", ends: "ends with", glob: "matches", regex: "matches pattern" };
        const negs = { contains: "doesn't contain", starts: "doesn't start with", ends: "doesn't end with", glob: "doesn't match", regex: "doesn't match pattern" };
        return { text: "name " + (neg ? negs[n.op] : pos[n.op]) + " " + v };
      }
      case "size": return { text: (neg ? "isn't " : "is ") + (n.op === "lt" ? "smaller than " : "larger than ") + n.mb + " MB" };
      case "age": return { text: (neg ? "isn't " : "is ") + (n.op === "lt" ? "newer than " : "older than ") + n.days + (n.days === 1 ? " day" : " days") };
      case "source": return { text: (neg ? "wasn't downloaded from " : "was downloaded from ") + orList(n.values) };
      case "text": return { text: (neg ? "doesn't contain " : "contains ") + orList(n.values, (x) => (n.op === "regex" ? "/" + x + "/" : `“${x}”`)) };
      case "xml": {
        const parts = [];
        if (n.root.length) parts.push("root " + orList(n.root, (r) => "<" + r + ">"));
        if (n.ns.length) parts.push("namespace " + orList(n.ns, shortUrl));
        return { text: (neg ? "isn't XML with " : "is XML with ") + andList(parts) };
      }
      case "columns": {
        const all = n.min >= n.columns.length;
        const cols = n.columns.length > 6 ? n.columns.slice(0, 6).join(", ") + "…" : n.columns.join(", ");
        return { text: (neg ? "isn't a table with " : "is a table with ") + (all ? "columns " : `${n.min}+ of the columns `) + cols, detail: n.columns.join(", ") };
      }
      case "archive": {
        const what = [];
        if (n.ext.length) what.push(orList(n.ext, (x) => "a ." + x + " file"));
        if (n.name) what.push(`something named “${n.name}”`);
        return { text: (neg ? "isn't an archive with " : "is an archive with ") + what.join(" called ") + " inside" };
      }
      case "dupe": return { text: neg ? "isn't an exact copy of an earlier file here" : "is an exact copy of an earlier file here" };
      case "ai": return { text: (neg ? AI_NAME + " says no to " : AI_NAME + " says yes to ") + `“${n.question}”` };
    }
    return { text: n.type };
  }

  function describeAction(rule) {
    const a = rule.action;
    if (a.op === "trash") return "move it to the Trash";
    let s = (a.op === "copy" ? "copy it to " : "move it to ") + (a.to || "…");
    if (a.classify) {
      const names = a.classify.categories.map((c) => c.name);
      s += names.length ? `, where ${AI_NAME} picks the subfolder: ${names.slice(0, 6).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}, or ${a.classify.other}` : `, where ${AI_NAME} names the subfolder`;
      if (a.classify.grow && names.length) s += " (or a new one)";
    }
    if (a.rename) s += a.rename.trim() === "{title}" ? `, with a name ${AI_NAME} gives it` : ", renamed " + a.rename + (a.rename.includes("{title}") ? ` ({title} is ${AI_NAME}'s name for it)` : "");
    if (a.unzip) s += ", then unpack it" + (a.trashArchive ? " and trash the archive" : "");
    return s;
  }
  function hasLeaf(rule, type) {
    let found = false;
    (function walk(nodes) { for (const n of nodes) { if (n.items) walk(n.items); else if (n.type === type) found = true; } })(rule.when);
    return found;
  }

  // ---------- presets ----------
  const PRESETS = [
    {
      key: "feeds",
      title: "Product feeds",
      smart: true,
      rule: {
        name: "Product feeds",
        folder: "~/Downloads",
        when: [
          { type: "ext", values: ["xml", "csv", "tsv", "txt", "yml", "xlsx", "gz", "zip"] },
          {
            type: "any",
            label: "Known feed format",
            items: [
              { type: "xml", ns: ["http://base.google.com/ns/1.0"], label: "Google Merchant / Meta XML" },
              { type: "xml", root: ["yml_catalog"], label: "Yandex Market YML" },
              { type: "columns", columns: ["id", "title", "description", "availability", "condition", "price", "link", "image_link", "brand", "gtin", "mpn"], min: 6, label: "Google / Meta CSV or TSV" },
              { type: "columns", columns: ["sku_id", "title", "description", "availability", "condition", "price", "link", "image_link", "brand"], min: 6, label: "TikTok catalog" },
            ],
          },
        ],
        action: { op: "move", to: "feeds", rename: "" },
      },
    },
    {
      key: "ae",
      title: "After Effects templates",
      smart: true,
      rule: {
        name: "AE templates",
        folder: "~/Downloads",
        when: [{ type: "archive", ext: ["aep", "aepx"], label: "After Effects project inside" }],
        action: { op: "move", to: "ae_templates", rename: "" },
      },
    },
    {
      key: "psd",
      title: "Photoshop files",
      smart: true,
      rule: {
        name: "Photoshop files",
        folder: "~/Downloads",
        when: [{ type: "any", label: "PSD, or an archive with one inside", items: [
          { type: "ext", values: ["psd", "psb"], label: "Photoshop file" },
          { type: "archive", ext: ["psd", "psb"], label: "Archive with a PSD inside" },
        ] }],
        action: { op: "move", to: "psd", rename: "" },
      },
    },
    {
      key: "invoices",
      get title() { return `Invoices (${AI_NAME} decides)`; },
      ai: true,
      rule: {
        name: "Invoices",
        folder: "~/Downloads",
        when: [
          { type: "ext", values: ["pdf", "png", "jpg", "jpeg", "heic"] },
          { type: "ai", question: "Is this an invoice, a bill or a receipt?", label: "Invoice or receipt" },
        ],
        action: { op: "move", to: "invoices/{year}", rename: "" },
      },
    },
    {
      key: "old-installers",
      title: "Trash old installers",
      rule: {
        name: "Old installers",
        folder: "~/Downloads",
        scope: "all",
        when: [{ type: "kind", values: ["installer"] }, { type: "age", op: "gt", days: 14 }],
        action: { op: "trash" },
      },
    },
    {
      key: "copies",
      title: "Trash exact copies",
      rule: {
        name: "Exact copies",
        folder: "~/Downloads",
        scope: "all",
        when: [{ type: "dupe" }],
        action: { op: "trash" },
      },
    },
    {
      key: "shots",
      title: "Screenshots",
      rule: {
        name: "Screenshots",
        folder: "~/Desktop",
        when: [
          { type: "kind", values: ["image"] },
          { type: "any", label: "Screenshot name", items: [
            { type: "name", op: "starts", value: "Screenshot" },
            { type: "name", op: "starts", value: "Screen Shot" },
            { type: "name", op: "starts", value: "Снимок экрана" },
          ] },
        ],
        action: { op: "move", to: "Screenshots/{year}-{month}", rename: "" },
      },
    },
    {
      key: "installers",
      title: "Installers",
      rule: { name: "Installers", folder: "~/Downloads", when: [{ type: "kind", values: ["installer"] }], action: { op: "move", to: "Installers", rename: "" } },
    },
    {
      key: "images",
      title: "Images",
      rule: { name: "Images", folder: "~/Downloads", when: [{ type: "kind", values: ["image"] }], action: { op: "move", to: "Images", rename: "" } },
    },
  ];

  const api = {
    HEAD_BYTES, KINDS, LEAF, GROUPS, NAME_OPS, TOKENS, PRESETS,
    newId, extOf, baseOf, kindOf, isArchiveName, catKey, pickCategory, catNorm, titleKey, needsTitle, cleanTitle, isPartialName, hashStr,
    normalizeFolder, safeRel, joinPath, isInside, sanitizeFileName,
    fillTemplate, tokenValues, tokenExtras, templateTokens, cleanValue, hostOf, plan,
    normalizeRule, normalizeNode,
    looksText, parseXmlHead, parseHeader, parseXlsxHeader,
    makeFacts, evaluate, aiKey, aiQuestions, usesContent, nodeCost, hasLeaf,
    describeLeaf, describeAction, shortUrl,
    setAiName: (n) => { AI_NAME = String(n || "Claude"); },
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SortaEngine = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
