/* The Rules view: presets, the rack of rule cards, ordering, turning rules on and off. */
import { assistantName } from "../../core/ai/options.js";
import * as E from "../../engine/index.js";
import { S } from "../../core/state.js";
import { pruneWaiting, save } from "../../core/store.js";
import { requestSweep, tick } from "../../core/watcher.js";
import { folderName, plural } from "../../lib/format.js";
import { clone } from "../../lib/util.js";
import { updateTray } from "../desktop-shell.js";
import { $, $$, ICON, h, reduceMotion, svg } from "../dom.js";
import { openEditor } from "../editor/editor.js";
import { sentenceEl } from "../sentence.js";
import { renderCounts, setView } from "../shell.js";
import { renderFolders } from "../sidebar.js";
import { toast } from "../toast.js";
import { renderWaiting } from "./waiting.js";

export function renderPresets() {
  const box = $("#presets");
  box.replaceChildren(
    h("span", { class: "eyebrow" }, "Start from"),
    ...E.PRESETS.map((p) =>
      h(
        "button",
        {
          class: "preset" + (p.ai ? " ai" : p.smart ? " smart" : ""),
          type: "button",
          onclick: () => {
            const raw = clone(p.rule);
            if (p.key !== "shots") raw.folder = $("#composerFolder").value || raw.folder;
            openEditor(E.normalizeRule(raw).rule, { isNew: true });
          },
        },
        h("i"),
        p.title,
      ),
    ),
  );
}

/* A card shows the rule's one-line summary; its full conditions open underneath. Without a
   summary yet, the conditions themselves show, cut to one line. */
const OPEN = new Set();
const leafCount = (nodes) => nodes.reduce((n, x) => n + (x.items ? leafCount(x.items) : 1), 0);
function cardBody(rule) {
  const open = OPEN.has(rule.id),
    full = sentenceEl(rule);
  const sum = rule.summary
    ? h(
        "p",
        { class: "rule-sum", title: rule.summaryManual ? "" : `Summary written by ${assistantName()}` },
        rule.summary,
      )
    : null;
  if (!sum) full.classList.add("clamp");
  const n = leafCount(rule.when);
  const more = h(
    "button",
    {
      class: "rule-more",
      type: "button",
      "aria-expanded": String(open),
      "aria-label": (open ? "Hide the checks of " : "Show the checks of ") + rule.name,
    },
    svg(ICON.down),
    h("span"),
  );
  const label = () => {
    more.lastChild.textContent = OPEN.has(rule.id) ? "Hide checks" : `${plural(n, "check")}`;
  };
  label();
  const box = h("div", { class: "rule-full" }, full);
  more.addEventListener("click", (e) => {
    e.stopPropagation();
    const art = more.closest(".rule");
    if (OPEN.has(rule.id)) OPEN.delete(rule.id);
    else OPEN.add(rule.id);
    const now = OPEN.has(rule.id);
    art.classList.toggle("open", now);
    more.setAttribute("aria-expanded", String(now));
    more.setAttribute("aria-label", (now ? "Hide the checks of " : "Show the checks of ") + rule.name);
    label();
  });
  // the toggle sits at the end of the title row, so every closed card is the same height
  return { more, sum, box };
}
function ruleCard(rule, idx, first) {
  const content = E.usesContent(rule),
    body = cardBody(rule);
  const sw = h("button", {
    class: "switch",
    type: "button",
    role: "switch",
    "aria-checked": String(rule.on),
    "aria-label": (rule.on ? "Turn off " : "Turn on ") + rule.name,
  });
  sw.addEventListener("click", (e) => {
    e.stopPropagation();
    setRuleOn(rule, !rule.on);
  });
  const main = h(
    "div",
    { class: "rule-main", role: "button", tabIndex: 0, "aria-label": "Edit " + rule.name },
    // the name has the first line to itself; the folder and badges sit on a quiet line under the summary
    h("div", { class: "rule-head" }, h("h3", { title: rule.name }, rule.name), body.more),
    body.sum || body.box,
    h(
      "div",
      { class: "rule-meta" },
      h("span", { class: "where", title: "Watches " + rule.folder }, rule.folder),
      content >= 3
        ? h("span", { class: "flag ai", title: `${assistantName()} decides for each file` }, `Asks ${assistantName()}`)
        : content >= 1
          ? h("span", { class: "flag look", title: "Looks inside the files" }, "Reads contents")
          : null,
      rule.scope === "all"
        ? h(
            "span",
            { class: "flag all", title: "Also sorts files that were already in the folder" },
            "Existing files too",
          )
        : null,
    ),
    body.sum ? body.box : null,
  );
  main.addEventListener("click", (e) => {
    if (!e.target.closest(".rule-more")) openEditor(rule);
  });
  main.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openEditor(rule);
    }
  });
  const slot = h(
    "div",
    {
      class: "slot",
      title: `${rule.action.op === "copy" ? "Copies" : "Moves"} files to ${rule.folder}/${rule.action.to}`,
    },
    h("span", { class: "num" }, String(rule.sorted || 0)),
    h("span", { class: "op" }, rule.action.op === "copy" ? "copy to" : "move to"),
    h("span", { class: "to" }, rule.action.to + "/"),
  );
  // order only matters among rules of the same folder, so the arrows step past other folders' rules
  const mates = S.rules.filter((r) => r.folder === rule.folder),
    k = mates.indexOf(rule),
    fn = folderName(rule.folder);
  const grip = h("span", { class: "grip", title: "Drag to change the order", "aria-hidden": "true" }, svg(ICON.grip));
  const tools = h(
    "div",
    { class: "rule-tools" },
    h(
      "button",
      {
        class: "btn ghost icon",
        type: "button",
        title: k === 0 ? `First of the ${fn} rules` : `Check before “${mates[k - 1].name}”`,
        "aria-label": `Move ${rule.name} up among the ${fn} rules`,
        disabled: k === 0,
        onclick: () => moveRule(rule, -1),
      },
      svg(ICON.up),
    ),
    grip,
    h(
      "button",
      {
        class: "btn ghost icon",
        type: "button",
        title: k === mates.length - 1 ? `Last of the ${fn} rules` : `Check after “${mates[k + 1].name}”`,
        "aria-label": `Move ${rule.name} down among the ${fn} rules`,
        disabled: k === mates.length - 1,
        onclick: () => moveRule(rule, 1),
      },
      svg(ICON.down),
    ),
  );
  const art = h(
    "article",
    {
      class:
        "rule" +
        (rule.on ? "" : " off") +
        (first ? "" : " no-anim") +
        (OPEN.has(rule.id) ? " open" : "") +
        (rule.summary ? " has-sum" : ""),
      "data-id": rule.id,
      style: `--i:${idx}`,
    },
    sw,
    main,
    slot,
    tools,
  );
  // drag by the grip (the card itself stays clickable)
  grip.addEventListener("pointerdown", () => {
    art.draggable = true;
  });
  art.addEventListener("dragstart", (e) => {
    if (!art.draggable) {
      e.preventDefault();
      return;
    }
    Drag.id = rule.id;
    art.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", rule.name);
  });
  art.addEventListener("dragend", () => {
    art.draggable = false;
    Drag.id = "";
    art.classList.remove("dragging");
    clearDrop();
  });
  art.addEventListener("dragover", (e) => {
    if (!Drag.id || Drag.id === rule.id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const r = art.getBoundingClientRect(),
      after = e.clientY > r.top + r.height / 2;
    if (Drag.over !== art || Drag.after !== after) {
      clearDrop();
      Drag.over = art;
      Drag.after = after;
      art.classList.add(after ? "drop-after" : "drop-before");
    }
  });
  art.addEventListener("dragleave", (e) => {
    if (!art.contains(e.relatedTarget)) {
      art.classList.remove("drop-before", "drop-after");
      if (Drag.over === art) Drag.over = null;
    }
  });
  art.addEventListener("drop", (e) => {
    e.preventDefault();
    const moving = S.rules.find((r) => r.id === Drag.id),
      after = Drag.after;
    clearDrop();
    if (!moving || moving === rule) return;
    const tops = rackTops();
    S.rules.splice(S.rules.indexOf(moving), 1);
    S.rules.splice(S.rules.indexOf(rule) + (after ? 1 : 0), 0, moving);
    save();
    renderRack();
    flipRack(tops);
    if (moving.folder !== rule.folder)
      toast(`Order only matters among rules of the same folder; ${moving.name} watches ${folderName(moving.folder)}.`);
  });
  return art;
}
const Drag = { id: "", over: null, after: false };
function clearDrop() {
  for (const el of $$("#rack .drop-before, #rack .drop-after")) el.classList.remove("drop-before", "drop-after");
  Drag.over = null;
}
const rackTops = () => new Map($$("#rack .rule").map((el) => [el.dataset.id, el.getBoundingClientRect().top]));
function flipRack(before) {
  if (reduceMotion) return;
  for (const el of $$("#rack .rule")) {
    const top = before.get(el.dataset.id);
    if (top == null) continue;
    const dy = top - el.getBoundingClientRect().top;
    if (dy)
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], {
        duration: 380,
        easing: "cubic-bezier(.2,.8,.2,1)",
      });
  }
}

export function renderRack(first) {
  const rack = $("#rack");
  if (!S.rules.length) {
    rack.replaceChildren(
      h(
        "div",
        { class: "empty" },
        h("div", { class: "holes", "aria-hidden": "true" }, ...Array.from({ length: 6 }, () => h("span"))),
        h(
          "div",
          null,
          h("h3", null, "No rules yet"),
          h(
            "p",
            null,
            "Describe what to sort in the box above, or start from one of the examples. Every rule shows a dry run of the files in its folder before anything moves.",
          ),
        ),
      ),
    );
    return;
  }
  rack.replaceChildren(...S.rules.map((r, i) => ruleCard(r, i, first)));
}

function setRuleOn(rule, on) {
  rule.on = on;
  const left = on ? 0 : pruneWaiting();
  save();
  renderRack();
  renderFolders();
  renderCounts();
  renderWaiting();
  updateTray();
  toast(
    on
      ? `${rule.name} is on. ${rule.scope === "all" ? "Files already" : "New files"} in ${folderName(rule.folder)} will be sorted.`
      : `${rule.name} is off.${left ? ` ${plural(left, "file")} no longer wait for ${assistantName()}.` : ""}`,
  );
  if (on) {
    if (rule.scope === "all") requestSweep(rule.folder);
    else tick();
  }
}

/* Swaps a rule with its neighbour among the rules of the same folder. */
function moveRule(rule, dir) {
  const mates = S.rules.filter((r) => r.folder === rule.folder);
  const other = mates[mates.indexOf(rule) + dir];
  if (!other) return;
  const tops = rackTops();
  const i = S.rules.indexOf(rule),
    j = S.rules.indexOf(other);
  S.rules[i] = other;
  S.rules[j] = rule;
  save();
  renderRack();
  flipRack(tops);
  $(
    `#rack .rule[data-id="${CSS.escape(rule.id)}"] .rule-tools .btn:${dir < 0 ? "first-child" : "last-child"}`,
  )?.focus();
}

export function renderDemoBanner() {
  const b = $("#demoBanner");
  b.hidden = false;
  const sim = h("button", { class: "btn small primary", type: "button" }, "Simulate a download");
  sim.addEventListener("click", () => {
    const n = S.io.simulateArrival();
    toast(`${n} landed in Downloads`);
    if (S.view !== "rules") setView("rules");
  });
  const row = h("div", { class: "row" }, sim);
  b.replaceChildren(
    h(
      "p",
      null,
      h("b", null, "Demo with example files. "),
      "Nothing on your computer is touched here. Install Sorta as an app to sort your real folders.",
    ),
    row,
  );
  const inst = S.desktop && S.desktop.install;
  if (inst)
    inst
      .state()
      .then((st) => {
        if (st === "available") {
          const ib = h("button", { class: "btn small", type: "button" }, "Install as app");
          ib.addEventListener("click", () =>
            inst
              .request()
              .then((r) => {
                if (r === "installed") toast("Sorta is installing. Open it from your Dock or Applications.");
              })
              .catch((e) => toast(e.message, { err: true })),
          );
          row.append(ib);
        } else if (st === "installed")
          row.append(h("span", { class: "where" }, "Installed. Open Sorta from your Dock."));
      })
      .catch(() => {});
}
