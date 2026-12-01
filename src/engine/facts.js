/* Facts about one file, loaded lazily and at most once each. */
import { extOf, isArchiveName, kindOf } from "./kinds.js";
import { parseHeader, parseXmlHead } from "./parse.js";
import { joinPath } from "./paths.js";

// ---------- facts ----------
/* entry: {name, size, mtimeMs}; loaders: {head(path) -> Promise<string>, archive(path) -> Promise<string[]>} */
export function makeFacts(folderAbs, entry, loaders) {
  const path = joinPath(folderAbs, entry.name);
  let headP = null,
    archP = null,
    srcP = null,
    dupP = null,
    xml = null,
    cols = null;
  // a file that can't be read counts as "doesn't fit", but the app hears about it
  const failed = (e) => {
    if (loaders.onError) loaders.onError(entry.name, e);
  };
  return {
    path,
    name: entry.name,
    ext: extOf(entry.name),
    kind: kindOf(entry.name),
    size: entry.size || 0,
    mtimeMs: entry.mtimeMs || 0,
    addedMs: entry.birthtimeMs || entry.mtimeMs || 0,
    head() {
      return (headP =
        headP ||
        Promise.resolve()
          .then(() => loaders.head(path))
          .then(
            (t) => t || "",
            (e) => {
              failed(e);
              return "";
            },
          ));
    },
    source() {
      return (srcP =
        srcP ||
        (loaders.source
          ? Promise.resolve(loaders.source(path)).then(
              (a) => (Array.isArray(a) ? a.filter((x) => typeof x === "string") : []),
              () => [],
            )
          : Promise.resolve([])));
    },
    // the name of an earlier file in the same folder with exactly the same bytes, or ""
    dupe() {
      return (dupP =
        dupP ||
        (loaders.dupe
          ? Promise.resolve()
              .then(() => loaders.dupe(path, entry))
              .then(
                (x) => x || "",
                (e) => {
                  failed(e);
                  return "";
                },
              )
          : Promise.resolve("")));
    },
    archive() {
      if (!isArchiveName(entry.name)) return Promise.resolve([]);
      return (archP =
        archP ||
        Promise.resolve()
          .then(() => loaders.archive(path))
          .then(
            (a) => (a || []).filter((e) => e && !/(^|\/)__MACOSX\//.test(e) && !/(^|\/)\.DS_Store$/.test(e)),
            (e) => {
              failed(e);
              return [];
            },
          ));
    },
    async xml() {
      return (xml = xml || parseXmlHead(await this.head()));
    },
    async columns() {
      if (cols) return cols;
      if (/^(xlsx|xlsm)$/.test(extOf(entry.name)) && loaders.xlsx) {
        try {
          cols = (await loaders.xlsx(path)) || [];
        } catch (e) {
          failed(e);
          cols = [];
        }
        return cols;
      }
      return (cols = parseHeader(await this.head()));
    },
  };
}
