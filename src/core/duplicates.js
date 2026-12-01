/* Exact copies: same size, then the same SHA-256. */
import * as E from "../engine/index.js";
import { S } from "./state.js";
import { semaphore } from "../lib/semaphore.js";
import { sha256js } from "../lib/sha256.js";

/* ——— Exact copies ———
   Two files are the same when they have the same size and the same SHA-256 of their bytes. Only
   files of the same size are ever read, and each hash is remembered by path, size and date. */
export const HASH_MAX = 256 * 1048576; // read whole in the window; bigger files are never called copies
const hashLane = semaphore(2);
const hashes = new Map();
export function hashOf(abs, st) {
  const k = abs + "|" + st.size + "|" + Math.round(st.mtimeMs);
  let p = hashes.get(k);
  if (!p) {
    p = hashLane(async () => {
      if (!st.size || st.size > HASH_MAX || !S.io.readBytes) return "";
      const bytes = await S.io.readBytes(abs);
      if (!globalThis.crypto?.subtle) return sha256js(bytes);
      return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (x) =>
        x.toString(16).padStart(2, "0"),
      ).join("");
    }).catch(() => "");
    hashes.set(k, p);
    if (hashes.size > 20000) hashes.delete(hashes.keys().next().value);
  }
  return p;
}
/* SHA-256 in plain JS, for windows without crypto.subtle (only secure pages have it). */

/* report.pdf before report (1).pdf before report (2).pdf, so when copies are moved together the
   file with the plain name is the one that's kept. */
export function copyOrder(a, b) {
  const key = (n) => {
    const m = /^(.*) \((\d+)\)(\.[^.]*)?$/.exec(n);
    return m ? [m[1] + (m[3] || ""), Number(m[2])] : [n, 0];
  };
  const [x, i] = key(a),
    [y, j] = key(b);
  return x === y ? i - j : x < y ? -1 : 1;
}
/* Name, size and arrival time of each file at the top of a folder, looked up once a minute. */
export const sizeIdx = new Map();
export function folderSizes(dirAbs) {
  const c = sizeIdx.get(dirAbs);
  if (c && Date.now() - c.t < 60000) return c.p;
  const p = (async () => {
    const out = [],
      gate = semaphore(8);
    const entries = (await S.io.list(dirAbs)).filter(
      (e) => e.isFile && !e.name.startsWith(".") && !E.isPartialName(e.name),
    );
    await Promise.all(
      entries.map((e) =>
        gate(async () => {
          const st = await S.io.stat(E.joinPath(dirAbs, e.name)).catch(() => null);
          if (st && st.isFile)
            out.push({ name: e.name, size: st.size, mtimeMs: st.mtimeMs, born: st.birthtimeMs || st.mtimeMs });
        }),
      ),
    );
    return out;
  })();
  sizeIdx.set(dirAbs, { t: Date.now(), p });
  p.catch(() => sizeIdx.delete(dirAbs));
  return p;
}
export function noteInFolder(dirAbs, x) {
  const c = sizeIdx.get(dirAbs);
  if (c)
    c.p = c.p.then(
      (a) => a.concat(x),
      () => [x],
    );
}
async function sameBytes(dirAbs, cands, abs, st) {
  const mine = await hashOf(abs, st);
  if (!mine) return "";
  for (const x of cands) {
    const p = E.joinPath(dirAbs, x.name);
    const xs = await S.io.stat(p).catch(() => null);
    if (xs && xs.isFile && xs.size === st.size && (await hashOf(p, xs)) === mine) return x.name;
  }
  return "";
}
/* The earlier file in the same folder with exactly the same bytes, or "". Earlier: it arrived
   first; for files that arrived together, the shorter name (report.pdf before report (1).pdf). */
export async function originalOf(path) {
  const dir = path.slice(0, path.lastIndexOf("/")),
    name = path.slice(dir.length + 1);
  const st = await S.io.stat(path).catch(() => null);
  if (!st || !st.isFile || !st.size || st.size > HASH_MAX) return "";
  const born = st.birthtimeMs || st.mtimeMs;
  const earlier = (x) =>
    x.born < born - 2000 ||
    (Math.abs(x.born - born) <= 2000 &&
      (x.name.length < name.length || (x.name.length === name.length && x.name < name)));
  const cands = (await folderSizes(dir))
    .filter((x) => x.size === st.size && x.name !== name && earlier(x))
    .sort((a, b) => a.born - b.born);
  return cands.length ? sameBytes(dir, cands, path, st) : "";
}
/* A file in dirAbs with exactly the bytes of src, or "". */
export async function twinIn(dirAbs, src, size) {
  if (!size || size > HASH_MAX) return "";
  const cands = (await folderSizes(dirAbs)).filter((x) => x.size === size && E.joinPath(dirAbs, x.name) !== src);
  if (!cands.length) return "";
  const st = await S.io.stat(src);
  return sameBytes(dirAbs, cands, src, st);
}
