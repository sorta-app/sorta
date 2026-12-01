/* Asking the AI about waiting files. One request at a time; each batch is sorted as soon as its answer
   arrives, so stopping halfway keeps what was already decided. The interface follows the run through
   "ask" events (start, each request, end) and "settled" events (a file left the Waiting list). */
import * as E from "../../engine/index.js";
import { IMG_TOKENS, STOP_CODES, picsPerRequest, planAsk, readProfile, tokOf } from "./ask-plan.js";
import { auto, runAuto } from "./auto-ask.js";
import { digest, imageFor } from "./digest.js";
import { assistantName, claudeError, claudeOpts } from "./options.js";
import { askPrompt } from "./prompts.js";
import { memAdd, memKey, memScanAll, pickSubfolder } from "./subfolders.js";
import { changed, emit, notice } from "../events.js";
import { factsFor } from "../facts.js";
import { logArrival } from "../history.js";
import { route } from "../routing.js";
import { perform } from "../sorter.js";
import { S } from "../state.js";
import { save } from "../store.js";
import { plural } from "../../lib/format.js";
import { uniq } from "../../lib/util.js";

const AUTO_PAUSE_MS = 3600e3; // after a stop error (no key, limit reached), automatic checks wait this long

/* What the AI needs to answer for this file: the yes/no questions and the subfolder picks of the
   rules that wait on it, in order, up to the rule that will take the file anyway. */
async function claudeNeeds(w, F) {
  const qs = [],
    cats = [],
    titles = [],
    ai = S.ai[w.key] || {};
  for (const r of S.rules.filter((x) => x.on && x.folder === w.folder)) {
    const ev = await E.evaluate(r, F, S.ai[w.key]);
    if (ev.result === true) break;
    if (ev.result !== null) continue;
    if (ev.matched === null) qs.push(...E.aiQuestions(r).filter((q) => !(E.aiKey(q) in ai)));
    if (r.action.classify && !(E.catKey(r) in ai)) cats.push(r);
    if (E.needsTitle(r) && !(E.titleKey(r) in ai)) titles.push(r);
    if (ev.matched === true) break; // only the subfolder or the name is missing: this rule takes it
  }
  return { qs: uniq(qs), cats, titles };
}

/** Stops the run after the request that's under way (which is cancelled where the provider allows). */
export function stopAsk() {
  const run = S.ask;
  if (!run) return;
  run.stopped = true;
  if (run.ctl) run.ctl.abort();
  emit("ask", { run });
}

const answersFor = (key) => (S.ai[key] ||= {});

/** What this batch needs: the questions, the subfolder tasks (one per rule) and the files to name. */
async function prepare(batch) {
  for (const j of batch) {
    j.F = factsFor(j.w.folder, j.w);
    Object.assign(j, await claudeNeeds(j.w, j.F));
  }
  const questions = uniq(batch.flatMap((j) => j.qs));
  const tasks = [];
  batch.forEach((j, i) => {
    for (const r of j.cats) {
      let t = tasks.find((x) => x.rule === r);
      if (!t) tasks.push((t = { rule: r, files: [] }));
      t.files.push(i + 1);
    }
  });
  const named = batch.map((j, i) => (j.titles.length ? i + 1 : 0)).filter(Boolean);
  return { questions, tasks, named };
}

/** The prompt and pictures for a batch. Pictures go in the order of the files; the text says which is which. */
async function request(batch, { questions, tasks, named }) {
  const images = [],
    picNo = {};
  for (let i = 0; i < batch.length; i++) {
    if (!batch[i].pic || images.length >= picsPerRequest()) continue;
    const b = await imageFor(batch[i].F);
    if (b) {
      images.push(b);
      picNo[i] = images.length;
    }
  }
  const parts = [];
  for (let i = 0; i < batch.length; i++) {
    const pic = picNo[i] ? ` (its picture is attached: picture ${picNo[i]} of ${images.length})` : "";
    parts.push(`FILE ${i + 1}${pic}\n${await digest(batch[i].F)}`);
  }
  const qFiles = questions.map((q) => batch.map((j, i) => (j.qs.includes(q) ? i + 1 : 0)).filter(Boolean));
  return { prompt: askPrompt(questions, qFiles, tasks, parts, named), images };
}

/** Records the AI's answers for a batch. Returns the AI's reasons, by file key, for the activity list. */
function applyAnswers(out, batch, { questions, tasks }) {
  const whys = {};
  const list = (k) => (out && Array.isArray(out[k]) ? out[k] : []);
  for (const n of list("names")) {
    const j = batch[Number(n.file) - 1];
    if (!j || !j.titles.length || typeof n.name !== "string") continue;
    const name = E.cleanTitle(n.name, j.F.ext);
    const ans = answersFor(j.w.key);
    for (const r of j.titles) ans[E.titleKey(r)] = { name };
    ans._t = Date.now();
  }
  for (const a of list("answers")) {
    const j = batch[Number(a.file) - 1];
    const q = questions[Number(a.q) - 1];
    if (!j || !q) continue;
    const ans = answersFor(j.w.key);
    ans[E.aiKey(q)] = a.yes === true;
    ans._t = Date.now();
    if (a.why) whys[j.w.key] = String(a.why).slice(0, 160);
  }
  for (const c of list("categories")) {
    const t = tasks[Number(c.task) - 1],
      file = Number(c.file),
      j = batch[file - 1];
    if (!t || !j || !t.files.includes(file) || typeof c.category !== "string" || !c.category.trim()) continue;
    const picked = pickSubfolder(t.rule, c.category);
    const ans = answersFor(j.w.key);
    ans[E.catKey(t.rule)] = { name: picked.name };
    ans._t = Date.now();
    // a subfolder the AI named itself goes into the memory with its description, so the next files,
    // in this rule and any rule sorting into the same folder name, land in it too
    if (picked.isNew) memAdd(memKey(t.rule), picked.name, typeof c.about === "string" ? c.about : "", "claude");
    whys[j.w.key] = picked.name + (c.why ? " — " + String(c.why).slice(0, 140) : "");
  }
  return whys;
}

/** Sorts the files of a batch that now have their answers. Returns a line about the last one. */
async function sortBatch(run, batch, whys, batchId) {
  let delay = 0,
    last = "";
  const ai = assistantName();
  for (const j of batch) {
    run.checked++;
    const rules = S.rules.filter((r) => r.on && r.folder === j.w.folder);
    const res = await route(rules, j.F, S.ai[j.w.key]);
    if (res.result === null) {
      run.unsure++;
      continue;
    }
    S.waiting = S.waiting.filter((x) => x.key !== j.w.key);
    emit("settled", { key: j.w.key });
    const why = whys[j.w.key];
    const because = why ? `. ${ai}: ${why}` : "";
    if (res.result === true) {
      const r = await perform(res.rule, j.F, {
        delay,
        batch: batchId,
        batchLabel: `After ${ai} checked`,
        note: why ? `${ai}: ${why}` : "",
        category: res.category,
        title: res.title,
      });
      if (r.ok) {
        run.sorted++;
        delay += 140;
        last = `${j.w.name}: sorted by ${res.rule.name}${because}`;
      } else {
        run.moveErr++;
        run.lastErr = r.error || run.lastErr;
        last = `${j.w.name}: ${ai} said yes, but it couldn't be moved. ${r.error || ""}`;
      }
    } else {
      run.stayed++;
      const rn = (S.rules.find((r) => r.id === j.w.ruleId) || {}).name || "the rule";
      logArrival({
        folder: j.w.folder,
        name: j.w.name,
        size: j.w.size,
        result: "none",
        reasons: [{ rule: rn, why: `${ai} said no` + (why ? ": " + why : "") }],
      });
      last = `${j.w.name} stays where it is${because}`;
    }
  }
  return last;
}

/** Asks the AI the rules' questions about waiting files. o.auto: started by itself, for new files. */
export async function askClaude(items, o = {}) {
  if (!S.sample) {
    notice(`${assistantName()} isn't available here.`, { error: true });
    return;
  }
  if (S.ask) return;
  await memScanAll().catch(() => 0);
  const plan = planAsk(items);
  const profile = readProfile();
  const run = (S.ask = {
    plan,
    total: items.length,
    checked: 0,
    sorted: 0,
    stayed: 0,
    failed: 0,
    unsure: 0,
    moveErr: 0,
    req: 0,
    inTok: 0,
    outTok: 0,
    t0: Date.now(),
    reqMs: [],
    ctl: null,
    stopped: false,
    done: false,
    error: "",
    lastErr: "",
    auto: !!o.auto,
  });
  emit("ask", { run });
  const batchId = E.newId("b");
  let last = "";
  try {
    for (const planned of plan.batches) {
      if (run.stopped) break;
      const batch = planned.filter((j) => S.waiting.some((x) => x.key === j.w.key)); // skips files left with Leave
      if (!batch.length) continue;
      const needs = await prepare(batch);
      let whys = {};
      if (needs.questions.length || needs.tasks.length || needs.named.length) {
        const t = Date.now();
        const { prompt, images } = await request(batch, needs);
        if (run.stopped) break;
        run.ctl = new AbortController();
        let out;
        try {
          out = await S.sample.json(prompt, {
            ...claudeOpts("read"),
            signal: run.ctl.signal,
            images: images.length ? images : undefined,
          });
        } catch (e) {
          if (e && e.code === "cancelled") break;
          run.req++;
          run.reqMs.push(Date.now() - t);
          run.inTok += tokOf(prompt) + images.length * IMG_TOKENS;
          if (STOP_CODES.includes(e && e.code)) {
            run.error = claudeError(e);
            if (run.auto) auto.pausedUntil = Date.now() + AUTO_PAUSE_MS;
            break;
          }
          run.failed += batch.length;
          run.checked += batch.length;
          run.lastErr = claudeError(e);
          emit("ask", { run });
          continue;
        }
        run.req++;
        run.reqMs.push(Date.now() - t);
        run.inTok += tokOf(prompt) + images.length * IMG_TOKENS;
        run.outTok += tokOf(JSON.stringify(out)) + profile.think;
        whys = applyAnswers(out, batch, needs);
      }
      last = (await sortBatch(run, batch, whys, batchId)) || last;
      save();
      changed("counts", "rules", "tray");
      emit("ask", { run });
    }
  } finally {
    S.ask = null;
    run.done = true;
    save();
    changed("waiting", "counts", "rules", "tray");
    emit("ask", { run });
    if (auto.keys.size && !auto.timer) auto.timer = setTimeout(runAuto, 3000); // new files that came in meanwhile
  }
  report(run, last);
}

/** Tells the person how the run went. */
function report(run, last) {
  const ai = assistantName();
  const done = run.sorted + run.stayed + run.moveErr;
  if (run.auto && done)
    notice("", {
      system:
        run.total === 1 && done === 1
          ? last
          : `${ai} checked ${plural(done, "new file")}: ${run.sorted} sorted, ${run.stayed} left in place`,
    });
  if (run.error) {
    notice(
      `${run.error} ${ai} checked ${done} of ${run.total} before stopping; the rest are still waiting.` +
        (run.auto ? " Automatic checks pause for an hour." : ""),
      { error: true },
    );
  } else if (run.total === 1 && done === 1) {
    notice(last, {
      ms: 7000,
      action: { label: "Activity", view: "activity", tab: run.sorted ? "sorted" : "arrivals" },
    });
  } else if (run.total === 1 && run.failed) {
    notice(run.lastErr, { error: true });
  } else {
    const tail =
      (run.moveErr ? `, ${run.moveErr} couldn't be moved (see Activity)` : "") +
      (run.failed ? `, ${run.failed} couldn't be checked (${run.lastErr})` : "") +
      (run.unsure ? `, ${run.unsure} still need an answer` : "");
    notice(
      `${run.stopped ? "Stopped. " : ""}${ai} checked ${plural(done, "file")}: ${run.sorted} sorted, ${run.stayed} left in place${tail}.`,
      { ms: 9000 },
    );
  }
}
