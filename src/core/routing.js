/* Which rule takes a file, and why the others didn't. */
import * as E from "../engine/index.js";
import { S } from "./state.js";

/* Quick pass on names alone: the rule's top-level extension / kind / name checks.
   Files that fail it are never opened or even looked up. */
export function nameGate(rule) {
  const leaves = rule.when.filter((n) => !n.items && ["ext", "kind", "name"].includes(n.type));
  if (!leaves.length) return null;
  const pseudo = { when: leaves };
  const none = { head: async () => "", archive: async () => [] };
  return (name) => E.evaluate(pseudo, E.makeFacts("/", { name, size: 0, mtimeMs: 0 }, none));
}
export const entryOf = (name, st) => ({ name, size: st.size, mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs });
export async function route(rules, F, ai) {
  const tried = [];
  for (const r of rules) {
    const ev = await E.evaluate(r, F, ai);
    if (ev.result === true || ev.result === null)
      return {
        rule: r,
        result: ev.result,
        trace: ev.trace,
        tried,
        category: ev.category,
        title: ev.title,
        matched: ev.matched,
      };
    tried.push({ rule: r, ev });
  }
  return { rule: null, result: false, tried };
}
/* "Fails: …" for the first top-level condition that failed. */
export function failText(ev) {
  const keys = [...ev.trace.keys()];
  const root = keys[keys.length - 1];
  for (const n of (root && root.items) || []) {
    if (ev.trace.get(n) !== false) continue;
    if (n.label) return "Fails: " + n.label;
    if (n.items)
      return n.type === "any" ? "Fails: none of the options match" : "Fails: part of the group doesn't match";
    return "Fails: " + E.describeLeaf(n).text;
  }
  return "Doesn't fit";
}
export function logArrival(x) {
  S.arrivals.unshift({ t: Date.now(), ...x });
  if (S.arrivals.length > 300) S.arrivals.length = 300;
}
