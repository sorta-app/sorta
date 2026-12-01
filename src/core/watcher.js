/* The watcher: notices files that arrive, routes them through the rules, and sweeps the files that were
   already there for rules set to "new and existing files".

   A file counts as arrived once it's been seen twice with the same size and date, at least a little
   while after it last changed, and no partial download (.part, .crdownload…) sits next to it. The first
   look at a folder only remembers what's there: those files are "known" and stay put. */
import * as E from "../engine/index.js";
import { queueAuto } from "./ai/auto-ask.js";
import { assistantName } from "./ai/options.js";
import { copyOrder } from "./duplicates.js";
import { changed, notice, status } from "./events.js";
import { factsFor } from "./facts.js";
import { activeFolders, isCandidate } from "./folders.js";
import { logArrival } from "./history.js";
import { entryOf, failText, nameGate, route } from "./routing.js";
import { perform, relTo } from "./sorter.js";
import { S, fileKey } from "./state.js";
import { save } from "./store.js";
import { folderName, plural } from "../lib/format.js";

const SETTLE_MS = 1200; // a file must be unchanged this long before it's sorted
const AGE_SWEEP_MS = 30 * 60e3; // files grow old while they sit there: age rules look again this often
const QUIET_AFTER = 12; // past this many files in one go, they're sorted without the animation

let watchTimer = null;
let ageTimer = null;
let ticking = false;
const pending = {}; // folder -> name -> {size, mtimeMs} seen on the last look
const sweepQueue = new Set();

export function startWatcher() {
  clearInterval(watchTimer);
  watchTimer = setInterval(tick, Math.max(1, S.settings.interval) * 1000);
  if (!ageTimer)
    ageTimer = setInterval(() => {
      for (const r of S.rules) if (r.on && r.scope === "all" && E.hasLeaf(r, "age")) sweepQueue.add(r.folder);
    }, AGE_SWEEP_MS);
  tick();
}

/** One look at every folder with a rule on, then the sweeps that were asked for. Never runs twice at once. */
export async function tick() {
  if (ticking || !S.ready) return;
  if (S.paused) {
    status("Paused");
    return;
  }
  ticking = true;
  try {
    for (const f of activeFolders()) await scanFolder(f);
    for (const f of [...sweepQueue]) {
      sweepQueue.delete(f);
      await sweepFolder(f);
    }
    S.lastTick = Date.now();
    const n = activeFolders().length;
    status(n ? `Watching ${plural(n, "folder")}` : "No rules are on");
  } catch (e) {
    status(e.message);
  } finally {
    ticking = false;
  }
}

/** Sorts the files already in a folder on the next tick (rules set to "new and existing files"). */
export function requestSweep(folder) {
  sweepQueue.add(folder);
  tick();
}

export function queueSweep(folder) {
  sweepQueue.add(folder);
}

export function togglePause() {
  S.paused = !S.paused;
  save();
  changed("pause", "folders", "tray");
  if (!S.paused) tick();
}

function setFolderError(folder, message) {
  if ((S.folderErr[folder] || "") === message) return;
  S.folderErr[folder] = message;
  changed("folders");
}

async function scanFolder(folder) {
  let entries;
  try {
    entries = await S.io.list(folder);
    setFolderError(folder, "");
  } catch (e) {
    setFolderError(folder, e.message);
    return;
  }
  if (!S.known[folder]) {
    S.known[folder] = {};
    for (const e of entries) if (isCandidate(e)) S.known[folder][e.name] = 1;
    save();
    return;
  }
  const known = S.known[folder];
  const names = new Set(entries.map((e) => e.name));
  let forgot = false;
  // files that left the folder are forgotten, so a new file with the same name counts as new
  for (const map of [known, S.skip[folder] || {}])
    for (const n in map)
      if (!names.has(n)) {
        delete map[n];
        forgot = true;
      }
  const pend = (pending[folder] ||= {});
  const ready = [];
  for (const e of entries) {
    if (!isCandidate(e) || known[e.name]) continue;
    if ([".part", ".crdownload", ".download"].some((x) => names.has(e.name + x))) continue;
    const st = await S.io.stat(E.joinPath(S.io.expand(folder), e.name)).catch(() => null);
    if (!st || !st.isFile) continue;
    const p = pend[e.name];
    if (p && p.size === st.size && p.mtimeMs === st.mtimeMs && Date.now() - st.mtimeMs > SETTLE_MS) {
      ready.push(entryOf(e.name, st));
      delete pend[e.name];
    } else pend[e.name] = { size: st.size, mtimeMs: st.mtimeMs };
  }
  for (const k in pend) if (!names.has(k)) delete pend[k];
  if (ready.length) await handleNew(folder, ready);
  else if (forgot) save();
}

/** Puts a file on the Waiting list for the AI, once. Returns whether it was added. */
function addWaiting(folder, f, key, rule) {
  if (S.waiting.some((w) => w.key === key)) return false;
  S.waiting.unshift({
    key,
    folder,
    name: f.name,
    size: f.size,
    mtimeMs: f.mtimeMs,
    birthtimeMs: f.birthtimeMs,
    ruleId: rule.id,
    t: Date.now(),
  });
  return true;
}

async function handleNew(folder, files) {
  const rules = S.rules.filter((r) => r.on && r.folder === folder);
  const done = [];
  const waitedKeys = [];
  const batch = E.newId("b");
  let delay = 0;
  for (const f of files) {
    S.known[folder][f.name] = 1;
    const F = factsFor(folder, f);
    const key = fileKey(folder, f);
    const out = await route(rules, F, S.ai[key]);
    const base = { folder, name: f.name, size: f.size };
    if (out.result === true) {
      const r = await perform(out.rule, F, {
        delay,
        quiet: done.length >= QUIET_AFTER,
        batch,
        batchLabel: "New files",
        category: out.category,
        title: out.title,
      });
      if (r.ok) {
        done.push(r.act);
        delay += 160;
        logArrival({ ...base, result: "sorted", rule: out.rule.name, to: r.act.to });
      } else logArrival({ ...base, result: r.skipped ? "skipped" : "error", rule: out.rule.name, why: r.error });
    } else if (out.result === null) {
      logArrival({ ...base, result: "waiting", rule: out.rule.name });
      if (addWaiting(folder, f, key, out.rule)) waitedKeys.push(key);
    } else {
      logArrival({
        ...base,
        result: "none",
        reasons: out.tried.map((t) => ({ rule: t.rule.name, why: failText(t.ev) })),
      });
    }
  }
  save();
  changed("counts", "folders", "activity", "waiting", "tray");
  // a file that flies to its rule updates the rule's count as it lands; the ones sorted quietly don't
  if (done.length > QUIET_AFTER) changed("rules");

  if (done.length) {
    const one = done.length === 1 ? done[0] : null;
    notice(one ? `Sorted ${one.newName}` : `Sorted ${done.length} files`, {
      exceptOn: "rules", // the Rules view shows it already: the file flies to its rule
      system: one
        ? `${one.newName} → ${folderName(one.folder)}/${relTo(one)}`
        : `Sorted ${done.length} files in ${folderName(folder)}`,
    });
  }
  const waited = waitedKeys.length;
  if (!waited) return;
  if (queueAuto(waitedKeys)) {
    notice(`${assistantName()} will check ${plural(waited, "new file")} in a few seconds`, {
      action: { label: "Waiting", view: "waiting" },
    });
  } else {
    notice(`${plural(waited, "file")} waiting for ${assistantName()}`, {
      action: { label: "Review", view: "waiting" },
      system: `${waited} file${waited > 1 ? "s are" : " is"} waiting for ${assistantName()} in ${folderName(folder)}`,
    });
  }
}

/* Rules set to "new and existing files" also sort what's already in the folder. Runs when such a rule
   is turned on or saved, and when the app starts. Order still decides: a file goes to the first rule it
   fits, and if that rule only sorts new files, the file stays. Files put back with Undo stay too. */
async function sweepFolder(folder) {
  if (!S.rules.some((r) => r.on && r.folder === folder && r.scope === "all")) return;
  const rules = S.rules.filter((r) => r.on && r.folder === folder);
  const entries = await S.io.list(folder).catch(() => null);
  if (!entries) return;
  const known = S.known[folder] || {},
    skip = S.skip[folder] || {};
  const todo = entries
    .filter((e) => isCandidate(e) && known[e.name] && !skip[e.name])
    .sort((a, b) => copyOrder(a.name, b.name));
  // names first: a file no rule could take by its name is never opened
  const gates = rules.map(nameGate);
  const gated = gates.every(Boolean);
  let moved = 0,
    waited = 0,
    delay = 0;
  const batch = E.newId("b");
  for (const e of todo) {
    if (gated && !(await passesAny(gates, e.name))) continue;
    const st = await S.io.stat(E.joinPath(S.io.expand(folder), e.name)).catch(() => null);
    if (!st || !st.isFile) continue;
    const f = entryOf(e.name, st);
    const F = factsFor(folder, f),
      key = fileKey(folder, f);
    const out = await route(rules, F, S.ai[key]);
    if (out.rule && out.rule.scope !== "all") continue; // its first rule only sorts new files
    if (out.result === true) {
      const r = await perform(out.rule, F, {
        delay,
        quiet: moved >= QUIET_AFTER,
        batch,
        batchLabel: "Files that were already there",
        category: out.category,
        title: out.title,
      });
      if (r.ok) {
        moved++;
        delay += 120;
      }
    } else if (out.result === null && addWaiting(folder, f, key, out.rule)) waited++;
  }
  if (!moved && !waited) return;
  save();
  changed("counts", "folders", "tray", "rules", "activity", "waiting");
  const parts = [];
  if (moved) parts.push(`sorted ${plural(moved, "file")} already in ${folderName(folder)}`);
  if (waited) parts.push(`${waited} wait${waited > 1 ? "" : "s"} for ${assistantName()}`);
  const msg = parts.join(", ");
  const text = msg[0].toUpperCase() + msg.slice(1);
  notice(text, {
    system: true,
    action: waited ? { label: "Review", view: "waiting" } : { label: "Activity", view: "activity" },
  });
}

async function passesAny(gates, name) {
  for (const g of gates) if ((await g(name)).result !== false) return true;
  return false;
}
