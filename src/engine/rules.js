/* The rule schema: turning any input (the AI's draft, an import, an old save) into a valid rule. */
import { GROUPS, KINDS, MAX_DEPTH, NAME_OPS } from "./kinds.js";
import { normalizeFolder, safeRel } from "./paths.js";
import { TOKENS, cleanValue } from "./templates.js";
import { list, newId, str, uniq } from "./util.js";

// ---------- normalization ----------
export function normValues(v, max = 40) {
  return uniq(
    list(v)
      .map((x) => str(x, 200))
      .filter(Boolean),
  ).slice(0, max);
}
export function normExts(v) {
  return uniq(
    list(v)
      .flatMap((x) => String(x).split(/[\s,;]+/))
      .map((x) =>
        x
          .trim()
          .toLowerCase()
          .replace(/^\*?\.+/, ""),
      )
      .filter((x) => /^[a-z0-9][a-z0-9._-]{0,15}$/.test(x)),
  ).slice(0, 40);
}

export function normalizeNode(raw, dropped, depth = 0) {
  if (!raw || typeof raw !== "object") {
    dropped.push("A condition that wasn't readable");
    return null;
  }
  const type = str(raw.type, 20).toLowerCase();
  const out = { type };
  if (raw.not === true) out.not = true;
  const label = str(raw.label, 70);
  if (label) out.label = label;

  if (GROUPS.includes(type)) {
    if (depth >= MAX_DEPTH) {
      dropped.push("A group nested too deeply");
      return null;
    }
    out.items = list(raw.items)
      .map((n) => normalizeNode(n, dropped, depth + 1))
      .filter(Boolean);
    if (!out.items.length) {
      dropped.push(`An empty "${type}" group`);
      return null;
    }
    return out;
  }
  switch (type) {
    case "ext": {
      out.values = normExts(raw.values ?? raw.value);
      if (!out.values.length) return drop("an extension check with no extensions");
      return out;
    }
    case "kind": {
      out.values = normValues(raw.values ?? raw.value)
        .map((x) => x.toLowerCase())
        .filter((x) => x in KINDS);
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
      out.values = normValues(raw.values ?? raw.value, 20).map((x) =>
        x
          .toLowerCase()
          .replace(/^https?:\/\//, "")
          .replace(/\/+$/, ""),
      );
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
    case "dupe":
      return out;
    case "ai": {
      out.question = str(raw.question ?? raw.value, 300);
      if (!out.question) return drop("a Claude check with no question");
      return out;
    }
    default:
      return drop(`a condition of type "${type || "?"}"`);
  }
  function drop(what) {
    dropped.push(what[0].toUpperCase() + what.slice(1));
    return null;
  }
}

export function validRegex(s) {
  try {
    new RegExp(s, "i");
    return true;
  } catch {
    return false;
  }
}

/* Returns {rule, dropped[], error}. `error` means the rule can't be used. */
export function normalizeRule(raw, opts = {}) {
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
    when: list(raw.when)
      .map((n) => normalizeNode(n, dropped))
      .filter(Boolean),
    action: {
      op,
      to: op === "trash" ? "" : str(a.to, 300),
      rename: op === "trash" ? "" : str(a.rename, 160),
      mkdir: a.mkdir !== false, // create the destination folder if missing
      onConflict: ["replace", "skip"].includes(a.onConflict) ? a.onConflict : "keep", // name taken: keep both / replace / skip
      unzip: op !== "trash" && a.unzip === true, // unpack archives after moving
      trashArchive: op !== "trash" && a.unzip === true && a.trashArchive === true,
      fields: normFields(a.fields, dropped),
      classify: op === "trash" ? null : normClassify(a.classify), // Claude picks a subfolder per file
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
  if (rule.action.classify && !/\{category\}/.test(rule.action.to))
    rule.action.to = rule.action.to ? rule.action.to.replace(/\/+$/, "") + "/{category}" : "{category}";
  if (op !== "trash") {
    try {
      rule.action.to = safeRel(rule.action.to, folder);
    } catch (e) {
      error = e.message;
    }
  }
  if (rule.action.rename && /[/\\]/.test(rule.action.rename)) {
    rule.action.rename = rule.action.rename.replace(/[/\\]/g, "-");
  }
  if (!rule.name) rule.name = defaultName(rule);
  if (!rule.when.length && !error) error = "Add at least one condition so the rule doesn't catch every file.";
  return { rule, dropped, error };
}

export function defaultName(rule) {
  if (rule.action.op === "trash") return "Clean up";
  const to = (rule.action.to || "")
    .split("/")[0]
    .replace(/\{.*?\}/g, "")
    .replace(/[_-]+/g, " ")
    .trim();
  return to ? to[0].toUpperCase() + to.slice(1) : "New rule";
}

/* Claude sorts matching files into subfolders: {categories: [{name, hint}], other, grow}.
   Each file goes to the one category that fits; "other" when none does, unless grow lets
   Claude name a new category (which is then added to the list). */
export function normClassify(v) {
  if (!v || typeof v !== "object") return null;
  const seen = new Set(),
    categories = [];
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
export const catKey = (rule) => "cat:" + rule.id;
/* Claude's answer -> the folder name to use */
// "Invoice" and "invoices" are the same subfolder
export const catNorm = (x) =>
  String(x || "")
    .toLowerCase()
    .trim()
    .replace(/s$/, "");
export function pickCategory(rule, answer) {
  const c = rule.action.classify;
  if (!c) return "";
  const want = cleanValue(answer);
  const hit = c.categories.find((x) => catNorm(x.name) === catNorm(want));
  if (hit) return hit.name;
  if (c.grow && want && want !== "unknown" && catNorm(want) !== catNorm(c.other)) return want.slice(0, 40);
  return c.other;
}

/* Values a rule reads out of a file to use in names: {name, from: "name"|"text", pattern} */
export function normFields(v, dropped) {
  const out = [];
  for (const f of list(v).slice(0, 6)) {
    if (!f || typeof f !== "object") continue;
    const name = str(f.name, 20)
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "");
    const pattern = str(f.pattern, 300);
    if (!name && !pattern) continue;
    if (!/^[a-z][a-z0-9_]*$/.test(name) || TOKENS.includes(name)) {
      dropped.push(`A value named “${f.name || "?"}” (use a short lowercase word that isn't a built-in token)`);
      continue;
    }
    if (!pattern || !validRegex(pattern)) {
      dropped.push(`The pattern for {${name}}`);
      continue;
    }
    out.push({ name, from: f.from === "text" ? "text" : "name", pattern });
  }
  return out;
}
