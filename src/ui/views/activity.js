/* The Activity view: sorted files with Undo, and every arrival with the reason. */
import { assistantName } from "../../core/ai/options.js";
import { batchStats } from "../../core/history.js";
import { undo, undoBatch } from "../../core/sorter.js";
import { S } from "../../core/state.js";
import { dayLabel, fmtTime, folderName, plural } from "../../lib/format.js";
import { $, $$, ICON, extBadge, h, svg } from "../dom.js";
import { openHelper } from "../helper.js";
import { renderCounts } from "../shell.js";
import { toast } from "../toast.js";

/* The lists show a page at a time, and a batch of more than BIG_BATCH files starts folded under its
   header: one sweep of a folder can sort thousands. */
const PAGE = 200;
const BIG_BATCH = 12;
const shownUpTo = { sorted: PAGE, arrivals: PAGE };
const unfolded = new Set();

function moreRow(left, tab) {
  const more = () => {
    shownUpTo[tab] += PAGE;
    renderActivity();
  };
  return h(
    "li",
    { class: "more-row" },
    h(
      "button",
      { class: "btn small ghost", type: "button", onclick: more },
      left > PAGE ? `Show ${PAGE} more of ${left.toLocaleString()}` : `Show ${left} more`,
    ),
  );
}

function batchRow(a, b) {
  const big = b.n > BIG_BATCH;
  const open = !big || unfolded.has(a.batch);
  const acts = h("div", { class: "acts" });
  if (big) {
    const toggle = () => {
      if (open) unfolded.delete(a.batch);
      else unfolded.add(a.batch);
      renderActivity();
    };
    acts.append(
      h(
        "button",
        { class: "btn small ghost", type: "button", "aria-expanded": String(open), onclick: toggle },
        open ? "Hide files" : "Show files",
      ),
    );
  }
  if (b.open) {
    const ub = h("button", { class: "btn small", type: "button" }, svg(ICON.undo), `Undo all ${b.open}`);
    ub.addEventListener("click", () => undoAll(a.batch, ub));
    acts.append(ub);
  } else acts.append(h("span", { class: "where" }, "All undone"));
  const also = [
    b.open && b.open < b.sorted && `${b.sorted - b.open} undone`,
    b.skipped && `${b.skipped} left in place`,
    b.failed && `${b.failed} couldn't be sorted`,
  ];
  return h(
    "li",
    { class: "batch" },
    h("span", { class: "batch-n" }, b.sorted.toLocaleString()),
    h(
      "div",
      { class: "meta" },
      h("b", null, a.batchLabel || "Sorted together"),
      h("small", null, [fmtTime(a.t), folderName(a.folder), ...also.filter(Boolean)].join(" · ")),
    ),
    acts,
  );
}

export function renderActivity() {
  const ul = $("#activityList");
  renderCounts();
  for (const b of $$("#view-activity .seg button")) b.setAttribute("aria-pressed", String(b.dataset.tab === S.actTab));
  $("#activityHint").textContent =
    S.actTab === "sorted"
      ? "Undo puts a file back where it was, and Sorta leaves it there."
      : "Every new file Sorta noticed, including the ones no rule took, and why.";
  if (S.actTab === "arrivals") return renderArrivals(ul);
  if (!S.activity.length) {
    ul.replaceChildren(
      h("li", { class: "empty-row" }, "Nothing yet. Every file Sorta moves shows up here with an Undo."),
    );
    return;
  }
  const batches = batchStats();
  const headed = new Set();
  const items = [];
  let rows = 0,
    left = 0,
    lastDay = "",
    lastBatch = "";
  for (const a of S.activity) {
    const b = a.batch && batches.get(a.batch);
    const grouped = b && b.sorted > 1;
    const folded = grouped && b.n > BIG_BATCH && !unfolded.has(a.batch);
    if (folded && headed.has(a.batch)) continue;
    if (rows >= shownUpTo.sorted) {
      if (grouped) headed.add(a.batch);
      left++;
      continue;
    }
    const i = rows++;
    const d = dayLabel(a.t);
    if (d !== lastDay) {
      items.push(h("li", { class: "day" }, d));
      lastDay = d;
      lastBatch = "";
    }
    if (grouped && a.batch !== lastBatch) {
      headed.add(a.batch);
      items.push(batchRow(a, b));
    }
    lastBatch = a.batch || "";
    if (folded) continue;
    if (a.op === "error" || a.op === "skip") {
      items.push(
        h(
          "li",
          { class: a.op === "error" ? "failed" : "skipped", style: `--i:${i}` },
          extBadge(a.name),
          h(
            "div",
            { class: "meta" },
            h("b", null, a.name),
            h("small", null, `${fmtTime(a.t)} · ${a.rule}: ${a.op === "skip" ? "left in place. " : ""}${a.error}`),
          ),
          h("span"),
        ),
      );
      continue;
    }
    const acts = h("div", { class: "acts" });
    if (!a.undone) {
      if (a.op !== "trash")
        acts.append(
          h(
            "button",
            {
              class: "btn small ghost icon",
              type: "button",
              title: "Show in Finder",
              "aria-label": "Show " + a.newName,
              onclick: () => S.io.reveal(a.unpacked || a.to).catch((e) => toast(e.message, { err: true })),
            },
            svg(ICON.eye),
          ),
        );
      acts.append(
        h("button", { class: "btn small", type: "button", onclick: () => undoOne(a) }, svg(ICON.undo), "Undo"),
      );
    } else acts.append(h("span", { class: "where" }, "Undone"));
    const where =
      a.op === "trash"
        ? ["moved to the Trash"]
        : [
            `${a.op === "copy" ? "copied" : "moved"} to `,
            h("span", { class: "mono" }, S.io.pretty(a.to).replace(/\/[^/]*$/, "/")),
          ];
    const extras = [
      a.replaced ? " · replaced the older copy (it's in the Trash)" : "",
      a.unpacked ? " · unpacked" + (a.archiveTrashed ? ", archive in the Trash" : "") : "",
      a.note ? " · " + a.note : "",
    ].join("");
    items.push(
      h(
        "li",
        { class: a.undone ? "undone" : "", style: `--i:${i}` },
        extBadge(a.name),
        h(
          "div",
          { class: "meta" },
          h("b", null, a.newName && a.newName !== a.name ? `${a.name} → ${a.newName}` : a.name),
          h("small", null, `${fmtTime(a.t)} · `, ...where, ` · ${a.rule}${extras}`),
        ),
        acts,
      ),
    );
  }
  if (left) items.push(moreRow(left, "sorted"));
  ul.replaceChildren(...items);
}

const ARRIVAL_TEXT = {
  sorted: "Sorted by",
  get waiting() {
    return `Waiting for ${assistantName()} in`;
  },
  none: "No rule took it",
  skipped: "Left in place by",
  error: "Couldn't sort with",
};
function renderArrivals(ul) {
  if (!S.arrivals.length) {
    ul.replaceChildren(
      h(
        "li",
        { class: "empty-row" },
        "No new files yet. Files that land in a watched folder show up here, sorted or not.",
      ),
    );
    return;
  }
  const items = [];
  let lastDay = "";
  S.arrivals.slice(0, shownUpTo.arrivals).forEach((x, i) => {
    const d = dayLabel(x.t);
    if (d !== lastDay) {
      items.push(h("li", { class: "day" }, d));
      lastDay = d;
    }
    const tone = x.result === "sorted" ? "ok" : x.result === "none" ? "none" : x.result === "waiting" ? "wait" : "bad";
    const label = x.result === "none" ? ARRIVAL_TEXT.none : `${ARRIVAL_TEXT[x.result] || x.result} ${x.rule || ""}`;
    const acts = h("div", { class: "acts" });
    const li = h(
      "li",
      { class: "arrival " + tone, style: `--i:${i}` },
      extBadge(x.name),
      h(
        "div",
        { class: "meta" },
        h("b", null, x.name),
        h(
          "small",
          null,
          `${fmtTime(x.t)} · ${folderName(x.folder)} · `,
          h("span", { class: "res" }, label),
          x.why ? " · " + x.why : "",
        ),
      ),
      acts,
    );
    if (x.result === "none") {
      const whyBox = h(
        "div",
        { class: "why", hidden: true },
        ...(x.reasons && x.reasons.length
          ? x.reasons.map((r) =>
              h(
                "div",
                { class: "ck n" },
                h("i", null, "✗"),
                h("span", null, `${r.rule}: ${r.why.replace(/^Fails: /, "")}`),
              ),
            )
          : [h("div", { class: "ck s" }, h("i", null, "–"), h("span", null, "No rule was on for this folder."))]),
      );
      const whyBtn = h("button", { class: "btn small ghost", type: "button", "aria-expanded": "false" }, "Why?");
      whyBtn.addEventListener("click", () => {
        whyBox.hidden = !whyBox.hidden;
        whyBtn.setAttribute("aria-expanded", String(!whyBox.hidden));
      });
      acts.append(
        whyBtn,
        h(
          "button",
          { class: "btn small", type: "button", onclick: () => openHelper({ folder: x.folder, pick: [x.name] }) },
          "Make a rule",
        ),
      );
      li.append(whyBox);
    }
    items.push(li);
  });
  const left = S.arrivals.length - shownUpTo.arrivals;
  if (left > 0) items.push(moreRow(left, "arrivals"));
  ul.replaceChildren(...items);
}

async function undoOne(act) {
  try {
    await undo(act);
    toast(act.op === "copy" ? `Removed the copy of ${act.newName}` : `Put ${act.name} back`);
  } catch (e) {
    toast("Couldn't undo: " + e.message, { err: true });
  }
}

async function undoAll(batch, btn) {
  btn.classList.add("busy");
  const { done, total } = await undoBatch(batch).finally(() => btn.classList.remove("busy"));
  toast(
    done === total
      ? `Put back ${plural(done, "file")}`
      : `Put back ${done} of ${total}. The rest were moved or deleted since.`,
    done === total ? {} : { err: true },
  );
}
