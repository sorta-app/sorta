/* The folder report: what's at the top of a folder, its biggest files and its exact copies. */
import * as E from "../engine/index.js";
import { HASH_MAX, folderSizes, hashOf, sizeIdx } from "./duplicates.js";
import { S } from "./state.js";

/* ——— Folder report ———
   What's at the top of a watched folder: how much, what kind, how long it's been there, the
   biggest files and the exact copies. Copies are found by size first, then by SHA-256, and only
   files of the same size are read (smallest first, up to 3 GB of reading in all). */

export async function buildReport(folder, progress) {
  const dir = S.io.expand(folder);
  sizeIdx.delete(dir);
  const [files, entries] = await Promise.all([folderSizes(dir), S.io.list(dir)]);
  const now = Date.now(),
    D = 864e5;
  const kinds = new Map();
  for (const f of files) {
    const k = E.kindOf(f.name) || (E.isArchiveName(f.name) ? "archive" : "other");
    const x = kinds.get(k) || { kind: k, n: 0, bytes: 0 };
    x.n++;
    x.bytes += f.size;
    kinds.set(k, x);
  }
  const AGES = [
    ["This week", 7],
    ["This month", 30],
    ["1 to 6 months", 182],
    ["6 to 12 months", 365],
    ["Over a year", Infinity],
  ];
  const ages = AGES.map(([label]) => ({ label, n: 0, bytes: 0 }));
  for (const f of files) {
    const i = AGES.findIndex(([, max]) => (now - f.born) / D < max);
    ages[i].n++;
    ages[i].bytes += f.size;
  }
  const bySize = new Map();
  for (const f of files)
    if (f.size && f.size <= HASH_MAX) {
      const a = bySize.get(f.size) || [];
      a.push(f);
      bySize.set(f.size, a);
    }
  const groups = [...bySize.values()].filter((a) => a.length > 1).sort((a, b) => a[0].size - b[0].size);
  const toRead = groups.reduce((n, a) => n + a.length, 0);
  const copies = [];
  let done = 0,
    read = 0,
    cut = false;
  for (const g of groups) {
    if (read + g[0].size * g.length > 3 * 1073741824) {
      cut = true;
      break;
    }
    const byHash = new Map();
    for (const f of g) {
      const x = await hashOf(E.joinPath(dir, f.name), { size: f.size, mtimeMs: f.mtimeMs });
      done++;
      read += f.size;
      if (done % 8 === 0) progress(`Comparing files of the same size: ${done} of ${toRead}`);
      if (x) byHash.set(x, (byHash.get(x) || []).concat(f));
    }
    for (const a of byHash.values()) {
      if (a.length < 2) continue;
      a.sort((x, y) => x.born - y.born || x.name.length - y.name.length || (x.name < y.name ? -1 : 1));
      copies.push({ keep: a[0], extra: a.slice(1), size: a[0].size });
    }
  }
  copies.sort((a, b) => b.size * b.extra.length - a.size * a.extra.length);
  return {
    folder,
    t: Date.now(),
    files: files.length,
    total: files.reduce((n, f) => n + f.size, 0),
    folders: entries.filter((e) => e.isDirectory && !e.name.startsWith(".")).length,
    kinds: [...kinds.values()].sort((a, b) => b.bytes - a.bytes),
    ages,
    biggest: files
      .slice()
      .sort((a, b) => b.size - a.size)
      .slice(0, 8),
    oldInstallers: files.filter((f) => E.kindOf(f.name) === "installer" && now - f.born > 14 * D),
    copies,
    cut,
    unread: toRead - done,
  };
}
