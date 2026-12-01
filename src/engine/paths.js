/* Folders and destinations. A destination never leaves the watched folder. */
import { str } from "./util.js";

// ---------- paths ----------
export function normalizeFolder(p) {
  let s = str(p, 400).replace(/\\/g, "/");
  if (!s) return "~/Downloads";
  if (/^(downloads|desktop|documents|pictures|movies|music)$/i.test(s))
    s = "~/" + s[0].toUpperCase() + s.slice(1).toLowerCase();
  if (!/^(~\/|\/|~$|[a-zA-Z]:\/)/.test(s)) s = "~/" + s.replace(/^\.?\//, "");
  s = s.replace(/\/+$/, "");
  return s || "~";
}

export function sanitizeSegment(x) {
  const s = String(x)
    .replace(/[\u0000-\u001f:*?"<>|]/g, "")
    .trim()
    .replace(/[. ]+$/, "");
  if (!s || s === "." || s === "..") throw new Error("A folder name in the destination is empty or not allowed.");
  return s.slice(0, 120);
}

/* Destination as a path relative to the watched folder. Absolute paths are
   accepted only when they point inside that folder; anything that would
   leave it ("..", another folder, "~") is refused. */
export function safeRel(to, folder) {
  let s = str(to, 400).replace(/\\/g, "/");
  if (!s) throw new Error("Choose a subfolder to put the files in, like feeds.");
  const f = folder ? normalizeFolder(folder) : "";
  if (f && (s === f || s.startsWith(f + "/"))) s = s.slice(f.length);
  else if (/^(~|\/|[a-zA-Z]:\/)/.test(s))
    throw new Error("The destination must be a subfolder of the watched folder, like ./feeds.");
  const parts = s.split("/").filter((x) => x && x !== ".");
  if (!parts.length) throw new Error("Choose a subfolder, not the watched folder itself.");
  if (parts.some((x) => x === "..")) throw new Error("The destination can't go above the watched folder.");
  return parts.map(sanitizeSegment).join("/");
}

export function joinPath(a, b) {
  return a.replace(/\/+$/, "") + "/" + b.replace(/^\/+/, "");
}

export function isInside(childReal, parentReal) {
  const p = parentReal.replace(/\/+$/, "");
  return childReal.startsWith(p + "/") && childReal.length > p.length + 1;
}

export function sanitizeFileName(n) {
  const s = String(n)
    .replace(/[\u0000-\u001f/\\:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  return s.slice(0, 180);
}
