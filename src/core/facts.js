/* Facts about a file for the rule engine, read through the I/O backend. */
import * as E from "../engine/index.js";
import { originalOf } from "./duplicates.js";
import { S } from "./state.js";

/* Files Sorta couldn't open: counted and shown, never silently treated as "doesn't fit". */
export const readIssues = { count: 0, last: "", files: [] };
function noteReadIssue(name, e) {
  readIssues.count++;
  readIssues.last = (e && e.message) || String(e);
  if (readIssues.files.length < 20) readIssues.files.push(name);
}
export function factsFor(folder, f) {
  const io = S.io;
  return E.makeFacts(io.expand(folder), f, {
    head: (p) => io.readHead(p),
    archive: (p) => io.listArchive(p),
    source: io.whereFrom ? (p) => io.whereFrom(p) : null,
    xlsx: io.xlsxHeader ? (p) => io.xlsxHeader(p) : null,
    dupe: (p) => originalOf(p),
    onError: noteReadIssue,
  });
}
