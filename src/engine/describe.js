/* Rules in plain words. */
import { aiName } from "./kinds.js";

// ---------- describing ----------
export function orList(a, wrap = (x) => x) {
  const w = a.map(wrap);
  if (w.length <= 1) return w.join("");
  return w.slice(0, -1).join(", ") + " or " + w[w.length - 1];
}
export function andList(a) {
  if (a.length <= 1) return a.join("");
  return a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
}
export function shortUrl(u) {
  return String(u)
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
}

/* Plain-language text for one leaf: {text, detail} */
export function describeLeaf(n) {
  const neg = !!n.not;
  switch (n.type) {
    case "ext":
      return { text: (neg ? "doesn't end in " : "ends in ") + orList(n.values, (x) => "." + x) };
    case "kind":
      return { text: (neg ? "isn't " : "is ") + orList(n.values, (k) => (/^[aeiou]/.test(k) ? "an " : "a ") + k) };
    case "name": {
      const v = n.op === "regex" ? "/" + n.value + "/" : `“${n.value}”`;
      const pos = {
        contains: "contains",
        starts: "starts with",
        ends: "ends with",
        glob: "matches",
        regex: "matches pattern",
      };
      const negs = {
        contains: "doesn't contain",
        starts: "doesn't start with",
        ends: "doesn't end with",
        glob: "doesn't match",
        regex: "doesn't match pattern",
      };
      return { text: "name " + (neg ? negs[n.op] : pos[n.op]) + " " + v };
    }
    case "size":
      return { text: (neg ? "isn't " : "is ") + (n.op === "lt" ? "smaller than " : "larger than ") + n.mb + " MB" };
    case "age":
      return {
        text:
          (neg ? "isn't " : "is ") +
          (n.op === "lt" ? "newer than " : "older than ") +
          n.days +
          (n.days === 1 ? " day" : " days"),
      };
    case "source":
      return { text: (neg ? "wasn't downloaded from " : "was downloaded from ") + orList(n.values) };
    case "text":
      return {
        text:
          (neg ? "doesn't contain " : "contains ") +
          orList(n.values, (x) => (n.op === "regex" ? "/" + x + "/" : `“${x}”`)),
      };
    case "xml": {
      const parts = [];
      if (n.root.length) parts.push("root " + orList(n.root, (r) => "<" + r + ">"));
      if (n.ns.length) parts.push("namespace " + orList(n.ns, shortUrl));
      return { text: (neg ? "isn't XML with " : "is XML with ") + andList(parts) };
    }
    case "columns": {
      const all = n.min >= n.columns.length;
      const cols = n.columns.length > 6 ? n.columns.slice(0, 6).join(", ") + "…" : n.columns.join(", ");
      return {
        text:
          (neg ? "isn't a table with " : "is a table with ") + (all ? "columns " : `${n.min}+ of the columns `) + cols,
        detail: n.columns.join(", "),
      };
    }
    case "archive": {
      const what = [];
      if (n.ext.length) what.push(orList(n.ext, (x) => "a ." + x + " file"));
      if (n.name) what.push(`something named “${n.name}”`);
      return { text: (neg ? "isn't an archive with " : "is an archive with ") + what.join(" called ") + " inside" };
    }
    case "dupe":
      return { text: neg ? "isn't an exact copy of an earlier file here" : "is an exact copy of an earlier file here" };
    case "ai":
      return { text: (neg ? aiName() + " says no to " : aiName() + " says yes to ") + `“${n.question}”` };
  }
  return { text: n.type };
}

export function describeAction(rule) {
  const a = rule.action;
  if (a.op === "trash") return "move it to the Trash";
  let s = (a.op === "copy" ? "copy it to " : "move it to ") + (a.to || "…");
  if (a.classify) {
    const names = a.classify.categories.map((c) => c.name);
    s += names.length
      ? `, where ${aiName()} picks the subfolder: ${names.slice(0, 6).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}, or ${a.classify.other}`
      : `, where ${aiName()} names the subfolder`;
    if (a.classify.grow && names.length) s += " (or a new one)";
  }
  if (a.rename)
    s +=
      a.rename.trim() === "{title}"
        ? `, with a name ${aiName()} gives it`
        : ", renamed " + a.rename + (a.rename.includes("{title}") ? ` ({title} is ${aiName()}'s name for it)` : "");
  if (a.unzip) s += ", then unpack it" + (a.trashArchive ? " and trash the archive" : "");
  return s;
}
export function hasLeaf(rule, type) {
  let found = false;
  (function walk(nodes) {
    for (const n of nodes) {
      if (n.items) walk(n.items);
      else if (n.type === type) found = true;
    }
  })(rule.when);
  return found;
}

/**
 * A rule's conditions as the parts of a sentence: plain strings, and one part per check
 * ({node, depth, text, detail, label}). The interface turns checks into chips; describeConditions
 * joins them into text.
 */
export function conditionParts(rule) {
  const parts = ["When a file "];
  if (!rule.when.length) parts.push({ placeholder: true, text: "… add a condition" });
  const add = (n, depth) => {
    if (n.items) {
      parts.push(n.type === "any" ? (n.not ? "is none of " : "is one of ") : n.not ? "isn't all of " : "");
      n.items.forEach((it, j) => {
        if (j) parts.push(n.type === "any" ? " or " : " and ");
        add(it, depth + 1);
      });
      return;
    }
    const d = describeLeaf(n);
    parts.push({ node: n, depth, text: d.text, detail: d.detail, label: n.label });
  };
  rule.when.forEach((n, i) => {
    if (i) parts.push(" and ");
    add(n, 0);
  });
  return parts;
}

/** "When a file …" in words, without the full stop. detail: options inside groups also say what they check. */
export function describeConditions(rule, { detail = false } = {}) {
  return conditionParts(rule)
    .map((p) => {
      if (typeof p === "string" || p.placeholder) return typeof p === "string" ? p : p.text;
      // a label names an option inside a group; on its own the plain description reads better
      return p.label && p.depth > 0 ? p.label + (detail ? " · " + p.text : "") : p.text;
    })
    .join("");
}
