/* Small helpers shared by the engine modules. */
// ---------- small helpers ----------
export const str = (v, max = 200) => (typeof v === "string" ? v : v == null ? "" : String(v)).trim().slice(0, max);
export const uniq = (a) => [...new Set(a)];
export const list = (v) => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]);
export let idSeq = 0;
export const newId = (p = "r") =>
  p + "_" + Date.now().toString(36) + (idSeq++).toString(36) + Math.random().toString(36).slice(2, 6);

export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}
