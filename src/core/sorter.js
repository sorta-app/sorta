/* Carrying out a rule's action on a file, and undoing it. Every action stays inside the rule's watched
   folder: the destination is checked after symlinks are resolved, and nothing is ever overwritten
   (a file with the same name is kept, skipped, or moved to the Trash, as the rule says). */
import * as E from "../engine/index.js";
import { assistantName } from "./ai/options.js";
import { memAdd, memKey } from "./ai/subfolders.js";
import { noteInFolder, twinIn } from "./duplicates.js";
import { changed, emit } from "./events.js";
import { S } from "./state.js";
import { save } from "./store.js";

const ACTIVITY_MAX = 500;
const UNDOABLE = ["move", "copy", "trash"];

/** The destination subfolder of an activity record, relative to its watched folder. */
export function relTo(act) {
  const base = S.io.expand(act.folder) + "/";
  return act.to.startsWith(base) ? act.to.slice(base.length).replace(/\/[^/]*$/, "") : act.to;
}

function record(act) {
  S.activity.unshift(act);
  if (S.activity.length > ACTIVITY_MAX) S.activity.length = ACTIVITY_MAX;
}

/** A free name in dir: "name.ext", else "name (2).ext", "name (3).ext"… */
async function freeName(io, dir, fileName) {
  const b = E.baseOf(fileName),
    x = E.extOf(fileName);
  let name = fileName;
  for (let i = 2; await io.exists(E.joinPath(dir, name)); i++) {
    if (i > 999) throw new Error("Too many files with that name already.");
    name = `${b} (${i})${x ? "." + x : ""}`;
  }
  return name;
}

/**
 * Carries out a rule's action on one file: move, copy or Trash, inside the rule's folder only.
 * opts: {category, title} the AI's answers for the rule; {batch, batchLabel} to undo files together;
 * {note} for the activity list; {quiet, delay} for the animation.
 * Resolves to {ok: true, act} or {ok: false, error, skipped?}; it never throws.
 */
export async function perform(rule, F, opts = {}) {
  const io = S.io,
    a = rule.action;
  const base = {
    id: E.newId("a"),
    t: Date.now(),
    name: F.name,
    folder: rule.folder,
    ruleId: rule.id,
    rule: rule.name,
    size: F.size,
    batch: opts.batch || "",
    batchLabel: opts.batchLabel || "",
  };
  const finish = (act) => {
    if (opts.note) act.note = act.note ? act.note + " · " + opts.note : opts.note;
    if (a.classify && opts.category && E.catNorm(opts.category) !== E.catNorm(a.classify.other))
      memAdd(memKey(rule), opts.category, "", "used");
    rule.sorted = (rule.sorted || 0) + 1;
    record(act);
    if (!opts.quiet) emit("sorted", { rule, file: F, delay: opts.delay || 0 });
    return { ok: true, act };
  };
  const skip = (why) => {
    record({ ...base, op: "skip", error: why });
    return { ok: false, skipped: true, error: why };
  };
  try {
    const folderAbs = io.expand(rule.folder);
    const src = E.joinPath(folderAbs, F.name);
    if (!(await io.exists(src))) throw new Error("The file isn't there any more.");
    if (a.op === "trash") {
      await io.trash(src);
      return finish({ ...base, op: "trash", newName: F.name, from: src, to: "" });
    }
    if (a.classify && !opts.category) return skip(`${assistantName()} hasn't picked a subfolder for it yet.`);
    if (E.needsTitle(rule) && opts.title == null) return skip(`${assistantName()} hasn't named it yet.`);
    const extra = await E.tokenExtras(rule, F, { category: opts.category, title: opts.title });
    const p = E.plan(rule, F, extra);
    const folderReal = await io.realpath(folderAbs);
    const destDir = E.joinPath(folderAbs, p.dir);
    if (!(await io.exists(destDir))) {
      if (a.mkdir === false) return skip(`${p.dir} doesn't exist, and this rule doesn't create folders.`);
      await io.mkdirp(destDir);
    }
    const destReal = await io.realpath(destDir);
    if (!E.isInside(destReal, folderReal)) throw new Error(`Refused: ${p.dir} leads outside ${rule.folder}.`);
    if (S.settings.trashCopies && a.op === "move") {
      const twin = await twinIn(destReal, src, F.size).catch(() => "");
      if (twin) {
        await io.trash(src);
        return finish({
          ...base,
          op: "trash",
          newName: F.name,
          from: src,
          to: "",
          note: `Exact copy of ${p.dir ? p.dir + "/" : ""}${twin}, which was already there`,
        });
      }
    }
    let name = p.fileName,
      replaced = false,
      replacedSize = 0;
    const taken = E.joinPath(destReal, name);
    if (await io.exists(taken)) {
      if (a.onConflict === "skip") return skip(`${name} is already in ${p.dir}, so the new one stays where it is.`);
      if (a.onConflict === "replace") {
        replacedSize = (await io.stat(taken)).size;
        await io.trash(taken);
        replaced = true;
      } else name = await freeName(io, destReal, name);
    }
    const dest = E.joinPath(destReal, name);
    if (a.op === "copy") await io.copy(src, dest);
    else await io.rename(src, dest);
    noteInFolder(destReal, { name, size: F.size, mtimeMs: F.mtimeMs, born: Date.now() });
    const act = { ...base, op: a.op, newName: name, from: src, to: dest, replaced };
    if (replaced) act.replacedSize = replacedSize;
    if (a.unzip && E.isArchiveName(name) && io.unpack) {
      const stem = E.baseOf(name).replace(/\.tar$/i, "");
      let dir = E.joinPath(destReal, stem);
      for (let i = 2; await io.exists(dir); i++) dir = E.joinPath(destReal, `${stem} (${i})`);
      try {
        await io.unpack(dest, dir);
        act.unpacked = dir;
        if (a.trashArchive) {
          await io.trash(dest);
          act.archiveTrashed = true;
        }
      } catch (e) {
        act.note = "Couldn't unpack it: " + e.message;
      }
    }
    return finish(act);
  } catch (e) {
    record({ ...base, op: "error", error: e.message });
    return { ok: false, error: e.message };
  }
}

/* Puts back a file Sorta moved to the Trash, but only the one it moved there: a file of the same name
   that's another size (one the person trashed themselves) stays in the Trash. */
async function untrash(name, to, size) {
  if (!(await S.io.untrash(name, to, { size }))) {
    throw new Error(`${name} isn't in the Trash any more, or a file with its name is back in its place.`);
  }
}

/** Reverses one activity record. Throws an Error that says why it couldn't. Doesn't save. */
async function undoOne(act) {
  const io = S.io;
  // put back by hand: no rule touches it again
  const keep = () => {
    (S.known[act.folder] ||= {})[act.name] = 1;
    (S.skip[act.folder] ||= {})[act.name] = 1;
  };
  if (act.op === "trash") {
    keep();
    await untrash(act.name, act.from, act.size);
  } else {
    if (act.unpacked && (await io.exists(act.unpacked))) await io.trash(act.unpacked);
    if (act.archiveTrashed) await untrash(act.newName, act.to, act.size);
    if (act.op === "move") {
      if (!(await io.exists(act.to))) throw new Error("It was moved or deleted since.");
      if (await io.exists(act.from)) throw new Error("Another file with that name is already back in its place.");
      keep();
      await io.rename(act.to, act.from);
    } else if (await io.exists(act.to)) await io.trash(act.to);
    // the older file this one replaced comes back from the Trash, if it's still there
    if (act.replaced) await untrash(act.newName, act.to, act.replacedSize).catch(() => {});
  }
  act.undone = true;
  const r = S.rules.find((x) => x.id === act.ruleId);
  if (r && r.sorted > 0) r.sorted--;
}

/** Undoes one sorted file. Throws an Error that says why it couldn't. */
export async function undo(act) {
  try {
    await undoOne(act);
  } finally {
    save();
    changed("activity", "rules", "counts");
  }
}

/** Undoes every file of a batch that's still undoable. Resolves to {done, total}. */
export async function undoBatch(batch) {
  const acts = S.activity.filter((a) => a.batch === batch && !a.undone && UNDOABLE.includes(a.op));
  let done = 0;
  for (const a of acts) {
    try {
      await undoOne(a);
      done++;
    } catch {
      // the rest still go back; the count says how many didn't
    }
  }
  save();
  changed("activity", "rules", "counts");
  return { done, total: acts.length };
}
