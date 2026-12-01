/* The editor's dry run: which files in the folder the rule would take right now. */
import { assistantName } from "../../core/ai/options.js";
import * as E from "../../engine/index.js";
import { factsFor, readIssues } from "../../core/facts.js";
import { isCandidate } from "../../core/folders.js";
import { entryOf, failText, nameGate } from "../../core/routing.js";
import { S, fileKey } from "../../core/state.js";
import { fmtSize, folderName } from "../../lib/format.js";
import { semaphore } from "../../lib/semaphore.js";
import { $, extBadge, h } from "../dom.js";
import { ED, edNormalized, renderFoot } from "./editor.js";
import { traceEl } from "./test-file.js";

export async function runDry() {
  const box = $("#edDry");
  if (!box || !ED.rule) return;
  const token = ++ED.dryToken;
  const { rule, error } = edNormalized();
  $("#edDryWhere").textContent = "Files in " + rule.folder + " right now";
  if (!rule.when.length) {
    ED.dry = null;
    box.replaceChildren(h("div", { class: "readout" }, "Add a condition to see which files it would catch."));
    renderFoot();
    return;
  }
  const io = S.io;
  let entries;
  try {
    entries = (await io.list(rule.folder)).filter(isCandidate);
  } catch (e) {
    box.replaceChildren(h("div", { class: "notes err" }, h("p", null, `Can't open ${rule.folder}: ${e.message}`)));
    return;
  }
  const progress = h("p", { class: "dry-progress" }, `Checking ${entries.length} files…`);
  box.replaceChildren(h("div", { class: "readout skel" }, h("span"), h("span")), progress);
  const issues0 = readIssues.count;
  const gateName = nameGate(rule);
  let done = 0,
    lastPaint = 0;
  const tickProgress = () => {
    done++;
    if (Date.now() - lastPaint > 120) {
      lastPaint = Date.now();
      progress.textContent = `Checked ${done} of ${entries.length} files…`;
    }
  };
  const capped = entries;
  const gate = semaphore(6);
  const idx = ED.orig ? S.rules.findIndex((x) => x.id === ED.orig.id) : S.rules.length;
  const earlier = S.rules.filter(
    (x, i) => x.on && x.folder === rule.folder && i < idx && (!ED.orig || x.id !== ED.orig.id),
  );
  const dirExists = new Map();
  const rows = await Promise.all(
    capped.map((e) =>
      gate(async () => {
        if (token !== ED.dryToken) return null;
        try {
          if (gateName) {
            // names first: most files stop here without being opened
            const g = await gateName(e.name);
            if (g.result === false)
              return {
                entry: { name: e.name, size: NaN, mtimeMs: 0 },
                ev: g,
                status: "no",
                taken: null,
                dest: "",
                newDir: "",
              };
          }
          let st;
          try {
            st = await io.stat(E.joinPath(io.expand(rule.folder), e.name));
          } catch {
            return null;
          }
          if (!st.isFile) return null;
          const entry = entryOf(e.name, st);
          const F = factsFor(rule.folder, entry);
          const ev = await E.evaluate(rule, F, S.ai[fileKey(rule.folder, entry)]);
          let status = ev.result === true ? "match" : ev.result === null ? "wait" : "no",
            taken = null,
            dest = "",
            newDir = "";
          if (status !== "no") {
            // an earlier rule that fits, or that waits for Claude, gets the file first
            for (const er of earlier) {
              const x = await E.evaluate(er, F, S.ai[fileKey(rule.folder, entry)]);
              if (x.result !== false) {
                taken = er;
                entry.takenMaybe = x.result === null;
                status = "taken";
                break;
              }
            }
            if (rule.action.op === "trash") dest = "Trash";
            else {
              try {
                const p = E.plan(rule, F, await E.tokenExtras(rule, F, { category: ev.category, title: ev.title }));
                dest = folderName(rule.folder) + "/" + p.dir + "/" + p.fileName;
                if (!dirExists.has(p.dir))
                  dirExists.set(
                    p.dir,
                    io.exists(E.joinPath(io.expand(rule.folder), p.dir)).catch(() => false),
                  );
                if (!(await dirExists.get(p.dir))) newDir = p.dir;
              } catch (err) {
                dest = "";
              }
            }
            if (status !== "taken" && S.skip[rule.folder]?.[e.name]) status = "kept";
            else if (status === "match" && newDir && rule.action.mkdir === false) status = "nofolder";
          }
          return { entry, F, ev, status, taken, dest, newDir };
        } finally {
          tickProgress();
        }
      }),
    ),
  );
  if (token !== ED.dryToken) return;
  const all = rows.filter(Boolean).sort((a, b) => b.entry.mtimeMs - a.entry.mtimeMs);
  const by = (s) => all.filter((r) => r.status === s);
  const unread = readIssues.count - issues0;
  ED.dry = {
    match: by("match"),
    wait: by("wait"),
    taken: by("taken"),
    kept: by("kept"),
    nofolder: by("nofolder"),
    no: by("no"),
    total: entries.length,
    error,
    unread: unread > 0 ? { count: unread, last: readIssues.last } : null,
  };
  renderDry();
  renderFoot();
}

export function renderDry() {
  const box = $("#edDry");
  if (!box || !ED.dry) return;
  const D = ED.dry;
  const all = ED.rule.scope === "all";
  const op = ED.rule.action.op;
  const verb = op === "copy" ? "be copied" : op === "trash" ? "go to the Trash" : "move";
  const when = !all ? "" : !ED.isNew && ED.rule.on ? " when you save" : " when you turn it on";
  const sum = h(
    "div",
    { class: "dry-sum" },
    h("span", null, h("b", null, String(D.total)), ` file${D.total === 1 ? "" : "s"} here now`),
    h(
      "span",
      { class: "pill " + (op === "trash" && all ? "danger" : "match") },
      all ? `${D.match.length} will ${verb}${when}` : `${D.match.length} fit`,
    ),
    D.wait.length ? h("span", { class: "pill wait" }, `${D.wait.length} would wait for ${assistantName()}`) : null,
    D.taken.length ? h("span", { class: "pill taken" }, `${D.taken.length} go to an earlier rule`) : null,
    D.kept.length ? h("span", { class: "pill taken" }, `${D.kept.length} you put back stay`) : null,
    D.nofolder.length
      ? h("span", { class: "pill wait" }, `${D.nofolder.length} need a folder that doesn't exist`)
      : null,
    !all && D.match.length
      ? h(
          "span",
          { class: "where", style: "flex-basis:100%" },
          "This rule sorts new files only, so these stay unless you move them with the button below.",
        )
      : null,
  );
  const unreadNote = D.unread
    ? h(
        "div",
        { class: "notes err" },
        h(
          "p",
          null,
          h("b", null, `Sorta couldn't read ${D.unread.count} file${D.unread.count > 1 ? "s" : ""}`),
          ", so they count as not fitting. ",
          D.unread.last,
        ),
        h("p", null, "Settings → File reading shows how Sorta reads files and can check again."),
      )
    : null;
  const list = h("ul", { class: "dry" });
  let i = 0;
  const newTag = (r) => (r.newDir ? h("span", { class: "new-dir" }, " · creates " + r.newDir) : null);
  const row = (r) => {
    const li = h("li", { class: r.status, style: `--i:${i++}` });
    const sub =
      r.status === "match"
        ? h("small", null, h("span", { class: "arrow" }, "→ "), r.dest, newTag(r))
        : r.status === "wait"
          ? h(
              "small",
              null,
              (r.ev.matched === true && ED.rule.action.classify
                ? `Waits for ${assistantName()} to pick the subfolder → `
                : `Waits for ${assistantName()}, then → `) + r.dest,
            )
          : r.status === "taken"
            ? h(
                "small",
                null,
                r.entry.takenMaybe
                  ? `Waits for ${assistantName()} in “${r.taken.name}” first`
                  : `Goes to “${r.taken.name}” first`,
              )
            : r.status === "kept"
              ? h("small", null, "You put this back with Undo, so Sorta leaves it")
              : r.status === "nofolder"
                ? h("small", null, `${r.newDir} doesn't exist, and this rule doesn't create folders, so it stays`)
                : h("small", null, whyNot(r));
    const btn = h(
      "button",
      { class: "dry-row", type: "button", "aria-expanded": String(ED.expanded.has(r.entry.name)) },
      extBadge(r.entry.name),
      h("span", { class: "nm" }, h("b", null, r.entry.name), sub),
      h("span", { class: "where" }, fmtSize(r.entry.size)),
    );
    btn.addEventListener("click", () => {
      if (ED.expanded.has(r.entry.name)) ED.expanded.delete(r.entry.name);
      else ED.expanded.add(r.entry.name);
      renderDry();
    });
    li.append(btn);
    if (ED.expanded.has(r.entry.name)) li.append(traceEl(r));
    return li;
  };
  const shown = [...D.match, ...D.wait, ...D.nofolder, ...D.taken, ...D.kept];
  shown.slice(0, 200).forEach((r) => list.append(row(r)));
  if (!shown.length)
    list.append(
      h(
        "li",
        { class: "empty-row" },
        "No file here fits this rule right now. New files that fit will be sorted once it's on.",
      ),
    );
  if (D.no.length) {
    const more = h(
      "button",
      { class: "dry-more", type: "button" },
      ED.showAll ? `Hide the ${D.no.length} that don't fit` : `Show the ${D.no.length} that don't fit, and why`,
    );
    more.addEventListener("click", () => {
      ED.showAll = !ED.showAll;
      renderDry();
    });
    list.append(h("li", null, more));
    if (ED.showAll) D.no.slice(0, 300).forEach((r) => list.append(row(r)));
  }
  box.replaceChildren(h("div", { class: "dr-sec" }, sum, unreadNote, list));
}
function whyNot(r) {
  return failText(r.ev);
}
