/* Which folders are watched, and which entries in them are files Sorta may sort. */
import * as E from "../engine/index.js";
import { S } from "./state.js";
import { uniq } from "../lib/util.js";

export function watchedFolders() {
  return uniq([...S.settings.watched, ...S.rules.map((r) => r.folder)]);
}
export function activeFolders() {
  return uniq(S.rules.filter((r) => r.on).map((r) => r.folder));
}
export function isCandidate(e) {
  return (
    e.isFile &&
    !e.isSymbolicLink &&
    !e.name.startsWith(".") &&
    !E.isPartialName(e.name) &&
    e.name !== "desktop.ini" &&
    !e.name.startsWith("~$") &&
    e.name !== "Thumbs.db"
  );
}
