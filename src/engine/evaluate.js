/* Matching: three-valued evaluation of a rule's conditions (true, false, or null: the AI decides). */
import { GROUPS, KINDS, LEAF, baseOf, isArchiveName } from "./kinds.js";
import { catKey, pickCategory } from "./rules.js";
import { cleanTitle, cleanValue, needsTitle, titleKey } from "./templates.js";
import { hashStr, uniq } from "./util.js";

// ---------- matching ----------
export function nodeCost(n) {
  if (GROUPS.includes(n.type)) return Math.max(0, ...n.items.map(nodeCost));
  return (LEAF[n.type] || { cost: 9 }).cost;
}
export function aiKey(question) {
  return "q" + hashStr(question.trim().toLowerCase());
}

export function globToRegex(g) {
  const esc = g
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp("^" + esc + "$", "i");
}

export async function evalLeaf(n, F, ai) {
  switch (n.type) {
    case "ext": {
      const nm = F.name.toLowerCase();
      return n.values.some((v) => nm.endsWith("." + v));
    }
    case "kind":
      return n.values.some((k) => (KINDS[k] || []).includes(F.ext));
    case "name": {
      const nm = F.name.toLowerCase(),
        v = n.value.toLowerCase();
      if (n.op === "starts") return nm.startsWith(v);
      if (n.op === "ends") return nm.endsWith(v) || baseOf(nm).endsWith(v);
      if (n.op === "glob") return globToRegex(n.value).test(F.name);
      if (n.op === "regex") {
        try {
          return new RegExp(n.value, "i").test(F.name);
        } catch {
          return false;
        }
      }
      return nm.includes(v);
    }
    case "size": {
      const b = n.mb * 1048576;
      return n.op === "lt" ? F.size < b : F.size > b;
    }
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
      if (n.op === "regex")
        return n.values.some((v) => {
          try {
            return new RegExp(v, "i").test(h);
          } catch {
            return false;
          }
        });
      const low = h.toLowerCase();
      return n.values.some((v) => low.includes(v.toLowerCase()));
    }
    case "xml": {
      const x = await F.xml();
      if (!x.root) return false;
      const rootOk = !n.root.length || n.root.some((r) => r.toLowerCase() === x.root);
      const nsOk =
        !n.ns.length ||
        n.ns.some((u) => {
          const k = stripScheme(u);
          return x.ns.some((have) => stripScheme(have) === k);
        });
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
    case "dupe":
      return !!(await F.dupe());
    case "ai": {
      const k = aiKey(n.question);
      return ai && k in ai ? !!ai[k] : null;
    }
  }
  return false;
}
export function stripScheme(u) {
  return String(u)
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
}

/* Three-valued: true, false, or null (needs Claude). trace maps node -> value. */
export async function evalNode(n, F, ai, trace) {
  let v;
  if (GROUPS.includes(n.type)) {
    const items = [...n.items].sort((a, b) => nodeCost(a) - nodeCost(b));
    let unknown = false;
    if (n.type === "all") {
      v = true;
      for (const it of items) {
        const r = await evalNode(it, F, ai, trace);
        if (r === false) {
          v = false;
          break;
        }
        if (r === null) unknown = true;
      }
      if (v === true && unknown) v = null;
    } else {
      v = false;
      for (const it of items) {
        const r = await evalNode(it, F, ai, trace);
        if (r === true) {
          v = true;
          break;
        }
        if (r === null) unknown = true;
      }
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
export async function evaluate(rule, F, ai) {
  const trace = new Map();
  const matched = await evalNode({ type: "all", items: rule.when }, F, ai || null, trace);
  let result = matched,
    category = "";
  if (matched === true && rule.action && rule.action.classify) {
    const a = ai ? ai[catKey(rule)] : undefined;
    if (a == null) result = null;
    // the app stores {name} once it has settled the pick (its subfolder memory knows names this rule's list doesn't)
    else if (typeof a === "object") {
      const n = cleanValue(a.name);
      category = n && n !== "unknown" ? n : rule.action.classify.other;
    } else category = pickCategory(rule, a);
  }
  let title = "";
  if (matched === true && rule.action && needsTitle(rule)) {
    const t = ai ? ai[titleKey(rule)] : undefined;
    if (t == null) result = null;
    else title = cleanTitle(typeof t === "object" ? t.name : t, F.ext);
  }
  return { result, trace, matched, category, title };
}

export function aiQuestions(rule) {
  const out = [];
  (function walk(nodes) {
    for (const n of nodes) {
      if (n.type === "ai") out.push(n.question);
      else if (n.items) walk(n.items);
    }
  })(rule.when);
  return uniq(out);
}
export function usesContent(rule) {
  let c = 0;
  (function walk(nodes) {
    for (const n of nodes) {
      if (n.items) walk(n.items);
      else c = Math.max(c, LEAF[n.type]?.cost || 0);
    }
  })(rule.when);
  return c;
}
