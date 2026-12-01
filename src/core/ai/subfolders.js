/* Subfolder memory: every subfolder an AI-picked rule has used or made, by destination. */
import * as E from "../../engine/index.js";
import { S } from "../state.js";
import { save } from "../store.js";

/* ——— Subfolder memory ———
   Sorta remembers every subfolder a "Claude picks the subfolder" rule has used or made, with what
   goes in it, by the destination's name. So docs/{category} in any watched folder knows the
   subfolders of docs, including ones another rule made. A rule's own list comes first. */
export const memKey = (rule) => {
  const to = rule.action.to || "",
    i = to.indexOf("{category}");
  return (i < 0 ? to : to.slice(0, i)).replace(/\/+$/, "").toLowerCase();
};
export const memLabel = (key) => (key ? key + "/" : "the watched folder");
/* how: "used" (a file went there), "rule" (named in a rule), "claude" (Claude made it), "disk" (found on disk) */
export function memAdd(key, name, hint, how) {
  name = E.cleanValue(name).slice(0, 40);
  if (!name || name === "unknown") return false;
  const m = (S.subfolders[key] = S.subfolders[key] || []);
  let e = m.find((x) => E.catNorm(x.name) === E.catNorm(name));
  const isNew = !e;
  if (!e) {
    if (m.length >= 80) return false;
    e = { name, hint: "", n: 0, t: Date.now() };
    if (how === "disk") e.disk = 1;
    m.push(e);
  }
  if (hint && (!e.hint || (e.auto && how !== "disk"))) {
    e.hint = String(hint).trim().slice(0, 160);
    e.auto = how === "disk" ? 1 : 0;
  }
  if (how === "used") {
    e.n = (e.n || 0) + 1;
    e.t = Date.now();
  }
  if (how !== "disk") delete e.hidden; // forgotten, then used or named again: it's back
  return isNew;
}
// forgetting hides it, so a folder that's still on disk isn't added back by the next look
export function memForget(key, name) {
  const e = (S.subfolders[key] || []).find((x) => x.name === name);
  if (e) e.hidden = 1;
  save();
}
export const memShown = (key) => (S.subfolders[key] || []).filter((x) => !x.hidden);
/* Folders already inside a rule's destination (docs/ for docs/{category}) join the memory, made by
   hand or not. Claude gets a few of the file names in each as a hint of what goes there. */
export async function memScanRule(rule) {
  const c = rule.action.classify;
  if (!c || !S.io) return 0;
  const to = rule.action.to || "",
    i = to.indexOf("{category}");
  const prefix = i < 0 ? "" : to.slice(0, i).replace(/\/+$/, "");
  if (!prefix || /[{}]/.test(prefix)) return 0; // the watched folder itself holds other rules' folders
  const dir = E.joinPath(S.io.expand(rule.folder), prefix),
    key = memKey(rule);
  let entries;
  try {
    entries = await S.io.list(dir);
  } catch {
    return 0;
  }
  let added = 0;
  for (const e of entries) {
    if (!e.isDirectory || e.name.startsWith(".") || E.catNorm(e.name) === E.catNorm(c.other)) continue;
    const known = (S.subfolders[key] || []).find((x) => E.catNorm(x.name) === E.catNorm(e.name));
    let hint = "";
    if (!known || !known.hint) {
      const inside = await S.io.list(E.joinPath(dir, e.name)).catch(() => []);
      const names = inside
        .filter((x) => x.isFile && !x.name.startsWith("."))
        .slice(0, 3)
        .map((x) => x.name);
      if (names.length) hint = ("holds files like " + names.join(", ")).slice(0, 160);
    }
    if (memAdd(key, e.name, hint, "disk")) added++;
  }
  return added;
}
export async function memScanAll() {
  let n = 0;
  for (const r of S.rules) if (r.action.classify) n += await memScanRule(r).catch(() => 0);
  return n;
}
// a rule's own subfolders join the memory too
export function memSeed(rule) {
  const c = rule.action.classify;
  if (c) for (const x of c.categories) memAdd(memKey(rule), x.name, x.hint, "rule");
}
/* The rule's own subfolders, then the ones Sorta remembers for its destination (most used first). */
export function subfoldersFor(rule) {
  const c = rule.action.classify;
  if (!c) return [];
  const out = c.categories.map((x) => ({ name: x.name, hint: x.hint || "" }));
  const mem = memShown(memKey(rule)).sort((x, y) => (y.n || 0) - (x.n || 0));
  for (const x of mem) {
    if (E.catNorm(x.name) === E.catNorm(c.other)) continue;
    const own = out.find((y) => E.catNorm(y.name) === E.catNorm(x.name));
    if (own) {
      if (!own.hint && x.hint) own.hint = x.hint;
    } else if (out.length < 40) out.push({ name: x.name, hint: x.hint || "" });
  }
  return out;
}
export function pickSubfolder(rule, answer) {
  const c = rule.action.classify,
    want = E.cleanValue(answer);
  const hit = subfoldersFor(rule).find((x) => E.catNorm(x.name) === E.catNorm(want));
  if (hit) return { name: hit.name, isNew: false };
  if (c.grow && want && want !== "unknown" && E.catNorm(want) !== E.catNorm(c.other))
    return { name: want.slice(0, 40), isNew: true };
  return { name: c.other, isNew: false };
}
