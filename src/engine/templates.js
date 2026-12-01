/* Name templates ({date}, {category}, {title}…) and where a file would go. */
import { baseOf, extOf } from "./kinds.js";
import { safeRel, sanitizeFileName } from "./paths.js";
import { uniq } from "./util.js";

// ---------- templates ----------
export const TOKENS = ["name", "ext", "date", "year", "month", "day", "source", "category", "title"];
export function tokenValues(facts) {
  const d = new Date(facts.mtimeMs || Date.now());
  const pad = (n) => String(n).padStart(2, "0");
  const y = String(d.getFullYear()),
    m = pad(d.getMonth() + 1),
    dd = pad(d.getDate());
  return { name: baseOf(facts.name), ext: extOf(facts.name), date: `${y}-${m}-${dd}`, year: y, month: m, day: dd };
}
export function cleanValue(v) {
  return String(v == null ? "" : v)
    .replace(/[\u0000-\u001f/\\:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, 60);
}
/* {token} -> value. Tokens the rule defines but couldn't fill become "unknown". */
export function fillTemplate(tpl, facts, extra) {
  const v = { ...tokenValues(facts), ...(extra || {}) };
  return String(tpl || "").replace(/\{(\w+)\}/g, (all, k) => (k in v ? v[k] || "unknown" : all));
}
export function templateTokens(rule) {
  const a = rule.action || {};
  return uniq((String(a.to || "") + " " + String(a.rename || "")).match(/\{(\w+)\}/g) || []).map((t) => t.slice(1, -1));
}
export function hostOf(url) {
  const m = /^[a-z]+:\/\/([^/?#:]+)/i.exec(String(url || ""));
  return m ? m[1].toLowerCase().replace(/^www\./, "") : "";
}

/* A name Claude gives a file: what it is, from whom, when. Longer than other values, no extension. */
export function cleanTitle(v, ext) {
  let t = String(v == null ? "" : v)
    .replace(/[\u0000-\u001f/\\:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (ext && t.toLowerCase().endsWith("." + ext.toLowerCase())) t = t.slice(0, -ext.length - 1);
  return t
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, 90)
    .trim();
}
export const titleKey = (rule) => "title:" + rule.id;
export const needsTitle = (rule) => templateTokens(rule).includes("title");

/* Values for the rule's own tokens: {source}, {category} (Claude's pick, passed in as known.category),
   {title} (Claude's name for the file; the old name until there is one) and the action's fields
   (read from the name or the text). */
export async function tokenExtras(rule, F, known) {
  const out = {};
  if (known && known.category) out.category = cleanValue(known.category);
  if (templateTokens(rule).includes("title")) out.title = cleanTitle(known && known.title, F.ext) || baseOf(F.name);
  const used = templateTokens(rule);
  if (used.includes("source") && F.source) out.source = cleanValue(hostOf((await F.source())[0]));
  for (const f of rule.action.fields || []) {
    if (!used.includes(f.name)) continue;
    const src = f.from === "text" ? await F.head() : F.name;
    let m = null;
    try {
      m = new RegExp(f.pattern, "i").exec(src || "");
    } catch {}
    out[f.name] = cleanValue(m ? (m[1] != null ? m[1] : m[0]) : "");
  }
  return out;
}

/* Where a file would go: {dir (relative), fileName}, or {trash: true}. */
export function plan(rule, facts, extra) {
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
