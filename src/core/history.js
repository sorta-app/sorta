/* What Sorta did and what arrived. Activity lists each file it sorted (with its Undo), skipped or
   couldn't move; arrivals list every new file it noticed, and why no rule took it. Both are saved
   in history.json, apart from state.json, and only when they changed: one sweep of a folder can sort
   thousands of files, and each of them stays undoable up to LIMITS.activity.

   The count of files sorted today is kept apart too, so it never stops at the length of the list. */
import { S } from "./state.js";

export const LIMITS = { activity: 10000, arrivals: 2000 };
export const UNDOABLE = ["move", "copy", "trash"];

let dirty = false;

/** History changed and should be saved. */
export function historyChanged() {
  dirty = true;
}

/** Whether history changed since the last call (store.js saves it then). */
export function takeHistoryChange() {
  const was = dirty;
  dirty = false;
  return was;
}

const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

function today() {
  const day = dayKey(Date.now());
  if (!S.sortedToday || S.sortedToday.day !== day) S.sortedToday = { day, n: 0 };
  return S.sortedToday;
}

/** Files sorted today (moved, copied or put in the Trash), less the ones undone. */
export function sortedToday() {
  return today().n;
}

function countSorted(act, delta) {
  const c = today();
  if (UNDOABLE.includes(act.op) && dayKey(act.t) === c.day) c.n = Math.max(0, c.n + delta);
}

/** Adds an activity record (newest first). */
export function record(act) {
  S.activity.unshift(act);
  if (S.activity.length > LIMITS.activity) S.activity.length = LIMITS.activity;
  countSorted(act, +1);
  dirty = true;
}

/** Marks an activity record undone. */
export function recordUndo(act) {
  act.undone = true;
  countSorted(act, -1);
  dirty = true;
}

/** Adds a new file to the arrivals list (newest first). */
export function logArrival(x) {
  S.arrivals.unshift({ t: Date.now(), ...x });
  if (S.arrivals.length > LIMITS.arrivals) S.arrivals.length = LIMITS.arrivals;
  dirty = true;
}

/** "Clear list" for one tab of Activity. Today's count stays: those files were still sorted. */
export function clearHistory(which) {
  if (which === "arrivals") S.arrivals = [];
  else S.activity = [];
  dirty = true;
}

/** Each batch in the whole history: its records, the files it sorted, how many of those can still be
    undone, and how many it left in place or couldn't move. */
export function batchStats() {
  const out = new Map();
  for (const a of S.activity) {
    if (!a.batch) continue;
    let b = out.get(a.batch);
    if (!b) out.set(a.batch, (b = { n: 0, sorted: 0, open: 0, skipped: 0, failed: 0 }));
    b.n++;
    if (UNDOABLE.includes(a.op)) {
      b.sorted++;
      if (!a.undone) b.open++;
    } else if (a.op === "skip") b.skipped++;
    else if (a.op === "error") b.failed++;
  }
  return out;
}

/** Today's count from older saves, which kept no count of their own. */
export function countFromHistory() {
  const c = today();
  c.n = S.activity.filter((a) => UNDOABLE.includes(a.op) && !a.undone && dayKey(a.t) === c.day).length;
}
