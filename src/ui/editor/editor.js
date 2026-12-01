/* The rule editor drawer: opening, the head, the readout, saving. */
import { assistantName } from "../../core/ai/options.js";
import * as E from "../../engine/index.js";
import { memScanRule, memSeed } from "../../core/ai/subfolders.js";
import { scheduleSummaries } from "../../core/ai/summaries.js";
import { copyOrder } from "../../core/duplicates.js";
import { factsFor } from "../../core/facts.js";
import { perform } from "../../core/sorter.js";
import { S } from "../../core/state.js";
import { pruneWaiting, save } from "../../core/store.js";
import { requestSweep, tick } from "../../core/watcher.js";
import { folderName } from "../../lib/format.js";
import { clone, debounce } from "../../lib/util.js";
import { updateTray } from "../desktop-shell.js";
import { autosize } from "../dictation.js";
import { $, ICON, h, reduceMotion, svg } from "../dom.js";
import { refineEl, renderThen, thenEl } from "./action.js";
import { renderConds } from "./conditions.js";
import { renderDry, runDry } from "./dry-run.js";
import { testZone } from "./test-file.js";
import { sentenceEl } from "../sentence.js";
import { renderAll, renderCounts, setView } from "../shell.js";
import { folderOptions } from "../sidebar.js";
import { toast } from "../toast.js";
import { renderRack } from "../views/rules.js";

// ------------------------------------------------------------------ editor drawer
export const DEFAULT_LEAF = {
  ext: () => ({ type: "ext", values: [] }),
  kind: () => ({ type: "kind", values: ["image"] }),
  name: () => ({ type: "name", op: "contains", value: "" }),
  size: () => ({ type: "size", op: "gt", mb: 100 }),
  age: () => ({ type: "age", op: "gt", days: 30 }),
  source: () => ({ type: "source", values: [] }),
  text: () => ({ type: "text", op: "contains", values: [] }),
  xml: () => ({ type: "xml", root: [], ns: [] }),
  columns: () => ({ type: "columns", columns: [], min: 0 }),
  archive: () => ({ type: "archive", ext: [], name: "" }),
  dupe: () => ({ type: "dupe" }),
  ai: () => ({ type: "ai", question: "" }),
};
export const typeOptions = () => [
  [
    "Name & type",
    [
      ["ext", "Extension"],
      ["kind", "File kind"],
      ["name", "Name"],
      ["size", "Size"],
      ["age", "Age"],
      ["dupe", "Exact copy"],
    ],
  ],
  ["Where it came from", [["source", "Downloaded from"]]],
  [
    "Reads contents",
    [
      ["xml", "XML structure"],
      ["columns", "Table columns"],
      ["text", "Text inside"],
      ["archive", "Inside an archive"],
    ],
  ],
  [`${assistantName()}`, [["ai", `${assistantName()} decides`]]],
];
export const ED = {
  open: false,
  rule: null,
  orig: null,
  isNew: false,
  notes: "",
  unsure: "",
  dropped: [],
  dry: null,
  dryToken: 0,
  showAll: false,
  expanded: new Set(),
  focusTok: null,
  pending: false,
};

export function openEditor(rule, o = {}) {
  ED.orig = o.isNew ? null : rule;
  ED.rule = clone(rule);
  ED.isNew = !!o.isNew;
  ED.notes = o.notes || "";
  ED.unsure = o.unsure || "";
  ED.dropped = o.dropped || [];
  ED.dry = null;
  ED.showAll = false;
  ED.expanded = new Set();
  ED.pending = false;
  ED.pop = !!o.pop;
  showDrawer();
  renderEditor();
  runDry();
}
export function openPending(text) {
  ED.pending = true;
  ED.rule = null;
  showDrawer();
  const d = $("#drawer");
  d.replaceChildren(
    h("div", { class: "dr-head" }, h("input", { value: "Drafting…", disabled: true, "aria-label": "Rule name" })),
    h(
      "div",
      { class: "dr-body" },
      h(
        "div",
        { class: "dr-sec" },
        h("h3", null, "What you asked"),
        h("div", { class: "readout" }, h("p", { class: "sentence" }, text)),
      ),
      h(
        "div",
        { class: "dr-sec" },
        h("h3", null, `${assistantName()} is writing the rule`),
        h("div", { class: "readout skel" }, h("span"), h("span"), h("span")),
      ),
      h(
        "div",
        { class: "dr-sec" },
        h("h3", null, "Dry run"),
        h("div", { class: "readout skel" }, h("span"), h("span")),
      ),
    ),
  );
}
function showDrawer() {
  const d = $("#drawer"),
    sc = $("#scrim");
  if (!ED.open) {
    ED.open = true;
    sc.hidden = false;
    d.setAttribute("aria-hidden", "false");
    requestAnimationFrame(() => {
      sc.classList.add("on");
      d.classList.add("open");
    });
  }
}
export function closeEditor() {
  if (!ED.open) return;
  ED.open = false;
  ED.dryToken++;
  const d = $("#drawer"),
    sc = $("#scrim");
  d.classList.remove("open");
  sc.classList.remove("on");
  d.setAttribute("aria-hidden", "true");
  setTimeout(() => {
    if (!ED.open) {
      sc.hidden = true;
      d.replaceChildren();
    }
  }, 450);
}

export function edNormalized() {
  return E.normalizeRule(clone(ED.rule), { folder: ED.rule.folder });
}
const scheduleDry = debounce(() => runDry(), 450);
export function changed(structural) {
  if (structural) renderConds();
  renderReadout();
  renderFoot();
  scheduleDry();
}

export function renderEditor() {
  const d = $("#drawer");
  const r = ED.rule;
  const name = h("input", { id: "edName", value: r.name, "aria-label": "Rule name", maxlength: 60 });
  name.addEventListener("input", () => {
    r.name = name.value;
  });
  const close = h(
    "button",
    { class: "btn ghost icon", type: "button", "aria-label": "Close", onclick: closeEditor },
    svg(ICON.x),
  );
  const head = h("div", { class: "dr-head" }, name, close);
  const sum = h("input", {
    id: "edSum",
    class: "dr-sum",
    value: r.summary || "",
    maxlength: 100,
    "aria-label": "One-line summary",
    placeholder: S.sample
      ? `One-line summary for the rules list (${assistantName()} writes it if you leave this empty)`
      : "One-line summary for the rules list",
  });
  sum.addEventListener("input", () => {
    const v = sum.value.trim();
    if (v) {
      r.summary = v;
      r.summaryManual = true;
    } else {
      delete r.summary;
      delete r.summaryManual;
      delete r.summaryKey;
    }
  });

  const folderSel = h(
    "select",
    { class: "field", id: "edFolder", "aria-label": "Watched folder" },
    ...folderOptions(r.folder),
  );
  folderSel.addEventListener("change", () => {
    r.folder = folderSel.value;
    const pre = $("#edToPrefix");
    if (pre) pre.textContent = folderName(r.folder) + "/";
    changed();
  });
  const sw = h("button", {
    class: "switch",
    type: "button",
    role: "switch",
    "aria-checked": String(!!r.on),
    "aria-label": "Rule on",
  });
  sw.addEventListener("click", () => {
    r.on = !r.on;
    sw.setAttribute("aria-checked", String(r.on));
    renderFoot();
    renderDry();
  });
  const whereRow = h(
    "div",
    { class: "where-row" },
    h("span", null, "Watches"),
    folderSel,
    h("span", { class: "spacer", style: "flex:1" }),
    h("span", null, "On"),
    sw,
  );
  const scopeHint = h("p", { class: "hint" });
  const segNew = h("button", { type: "button" }, "New files only");
  const segAll = h("button", { type: "button" }, "New and existing files");
  const paintScope = () => {
    segNew.setAttribute("aria-pressed", String(r.scope !== "all"));
    segAll.setAttribute("aria-pressed", String(r.scope === "all"));
    scopeHint.textContent =
      r.scope === "all"
        ? `Files already in ${folderName(r.folder)} are sorted too, as soon as the rule is on. Files you put back with Undo stay where they are.`
        : `Only files that arrive after the rule is on. Files already in ${folderName(r.folder)} stay unless you move them with the button below.`;
  };
  segNew.addEventListener("click", () => {
    r.scope = "new";
    paintScope();
    changed();
  });
  segAll.addEventListener("click", () => {
    r.scope = "all";
    paintScope();
    changed();
  });
  const scopeRow = h(
    "div",
    { class: "scope-row" },
    h("span", null, "Sorts"),
    h("div", { class: "seg", role: "group", "aria-label": "Which files the rule sorts" }, segNew, segAll),
    scopeHint,
  );
  paintScope();
  folderSel.addEventListener("change", paintScope);

  const readout = h(
    "div",
    { class: "dr-sec" },
    h("h3", null, "Reads as"),
    h("div", { class: "readout", id: "edReadout" }),
  );
  const notes = h("div", { id: "edNotes" });
  const conds = h(
    "div",
    { class: "dr-sec" },
    h("h3", null, "When", h("span", { class: "r" }, "all of these are true")),
    h("div", { class: "cond-list", id: "edConds" }),
  );
  const then = thenEl();
  const refine = S.sample ? refineEl() : null;
  const dry = h(
    "div",
    { class: "dr-sec" },
    h("h3", null, "Dry run", h("span", { class: "r", id: "edDryWhere" }, "")),
    h("div", { id: "edDry" }, h("div", { class: "readout skel" }, h("span"), h("span"))),
  );
  const body = h("div", { class: "dr-body" }, whereRow, scopeRow, readout, notes, conds, then, refine, dry, testZone());
  const foot = h("div", { class: "dr-foot", id: "edFoot" });
  d.replaceChildren(head, h("div", { class: "dr-sum-row" }, sum), body, foot);
  renderReadout();
  renderNotes();
  renderConds();
  renderThen();
  renderFoot();
  ED.pop = false;
  if (ED.isNew && !r.name) name.focus();
}

function renderReadout() {
  const box = $("#edReadout");
  if (!box) return;
  const { rule, dropped, error } = edNormalized();
  const todo = [...dropped, error].filter(Boolean);
  const ageNew = E.hasLeaf(rule, "age") && rule.scope !== "all";
  box.replaceChildren(
    sentenceEl(rule, { withAction: true, detail: true, pop: ED.pop }),
    todo.length
      ? h(
          "p",
          { class: "composer-note err", style: "margin-top:6px" },
          "Not finished: " + todo.join("; ").replace(/\.;/g, ";"),
        )
      : "",
    ageNew
      ? h(
          "p",
          { class: "composer-note", style: "margin-top:6px;color:var(--amber)" },
          "Heads-up: this rule checks age but only sorts new files, and a new file is never old. Switch “Sorts” to “New and existing files”.",
        )
      : "",
  );
}
function renderNotes() {
  const box = $("#edNotes");
  if (!box) return;
  const parts = [];
  if (ED.notes || ED.unsure)
    parts.push(
      h(
        "div",
        { class: "notes claude" },
        ED.notes ? h("p", null, h("b", null, `${assistantName()}: `), ED.notes) : null,
        ED.unsure ? h("p", null, h("b", null, "Question: "), ED.unsure) : null,
      ),
    );
  if (ED.dropped.length)
    parts.push(
      h(
        "div",
        { class: "notes" },
        h(
          "p",
          null,
          h("b", null, "Left out because Sorta can't use it: "),
          ED.dropped.join("; ") + ". Check the rule and the dry run.",
        ),
      ),
    );
  box.replaceChildren(...parts);
  box.hidden = !parts.length;
}

export function renderFoot() {
  const f = $("#edFoot");
  if (!f) return;
  const r = ED.rule;
  const { error } = edNormalized();
  const parts = [];
  if (!ED.isNew) {
    const del = h("button", { class: "btn danger", type: "button" }, "Delete");
    let armed = false;
    del.addEventListener("click", () => {
      if (!armed) {
        armed = true;
        del.textContent = "Click again to delete";
        setTimeout(() => {
          armed = false;
          del.textContent = "Delete";
        }, 3000);
        return;
      }
      S.rules = S.rules.filter((x) => x.id !== ED.orig.id);
      S.waiting = S.waiting.filter((w) => w.ruleId !== ED.orig.id);
      save();
      closeEditor();
      renderAll();
      updateTray();
      toast(`Deleted ${ED.orig.name}`);
    });
    parts.push(del);
  }
  parts.push(h("span", { class: "spacer" }));
  if (error) parts.push(h("span", { class: "flag err", title: error }, "Needs a fix"));
  const n = ED.dry ? ED.dry.match.length : 0;
  if (n && !(r.scope === "all" && (r.on || ED.isNew))) {
    const now = h(
      "button",
      { class: "btn", type: "button", disabled: !!error },
      `${r.action.op === "copy" ? "Copy" : "Move"} ${n} file${n > 1 ? "s" : ""} now`,
    );
    now.addEventListener("click", () => sortExisting(now));
    parts.push(now);
  }
  parts.push(h("button", { class: "btn ghost", type: "button", onclick: closeEditor }, "Cancel"));
  if (ED.isNew) {
    parts.push(
      h(
        "button",
        { class: "btn", type: "button", disabled: !!error, onclick: () => saveEditor(false) },
        "Save, keep off",
      ),
    );
    parts.push(
      h(
        "button",
        { class: "btn primary", type: "button", disabled: !!error, onclick: () => saveEditor(true) },
        "Turn on",
      ),
    );
  } else {
    parts.push(
      h("button", { class: "btn primary", type: "button", disabled: !!error, onclick: () => saveEditor(r.on) }, "Save"),
    );
  }
  f.replaceChildren(...parts);
}

function saveEditor(on, opts = {}) {
  const { rule, error } = edNormalized();
  if (error) {
    toast(error, { err: true });
    return null;
  }
  scheduleSummaries();
  rule.on = !!on;
  if (ED.orig) {
    const i = S.rules.findIndex((x) => x.id === ED.orig.id);
    rule.sorted = ED.orig.sorted;
    if (i >= 0) S.rules[i] = rule;
    else S.rules.push(rule);
  } else {
    S.rules.push(rule);
    $("#prompt").value = "";
    autosize($("#prompt"));
  }
  if (!S.settings.watched.includes(rule.folder)) S.settings.watched.push(rule.folder);
  memSeed(rule);
  if (!rule.on) pruneWaiting();
  memScanRule(rule).then((n) => {
    if (n) save();
  });
  save();
  closeEditor();
  renderAll();
  updateTray();
  requestAnimationFrame(() => {
    const card = $(`.rule[data-id="${CSS.escape(rule.id)}"]`);
    if (card) {
      card.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
      if (!reduceMotion)
        card.animate(
          [{ boxShadow: "0 0 0 4px var(--accent-soft)", borderColor: "var(--accent)" }, { boxShadow: "none" }],
          { duration: 1400, easing: "ease-out" },
        );
    }
  });
  if (!opts.silent) toast(on ? `${rule.name} is on` : `${rule.name} saved. It's off until you turn it on.`);
  if (on) {
    if (rule.scope === "all" && !opts.noSweep) requestSweep(rule.folder);
    else tick();
  }
  return rule;
}

async function sortExisting(btn) {
  const matches = ED.dry ? ED.dry.match.slice().sort((a, b) => copyOrder(a.entry.name, b.entry.name)) : [];
  const rule = saveEditor(!!ED.rule.on, { silent: true, noSweep: true });
  if (!rule) return;
  btn && btn.classList.add("busy");
  let ok = 0,
    delay = 0;
  const batch = E.newId("b");
  for (const m of matches) {
    const F = factsFor(rule.folder, m.entry);
    const r = await perform(rule, F, {
      delay,
      batch,
      batchLabel: "Sorted from the dry run",
      quiet: ok >= 12,
      category: m.ev && m.ev.category,
      title: m.ev && m.ev.title,
    });
    if (r.ok) {
      ok++;
      delay += 120;
    }
  }
  if (ok > 12) setTimeout(() => renderRack(), delay + 1200);
  save();
  renderCounts();
  toast(
    `${rule.action.op === "copy" ? "Copied" : "Moved"} ${ok} of ${matches.length} file${matches.length > 1 ? "s" : ""}`,
    ok ? { action: "Activity", onAction: () => setView("activity") } : { err: true },
  );
}
