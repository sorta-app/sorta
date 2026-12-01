/* The Waiting view: files that wait for the AI, and the run that asks about them. */
import * as E from "../../engine/index.js";
import { IMG_TOKENS, PER_REQUEST, picsPerRequest, planAsk } from "../../core/ai/ask-plan.js";
import { askClaude, stopAsk } from "../../core/ai/ask.js";
import { assistantName, usageNote } from "../../core/ai/options.js";
import { subfoldersFor } from "../../core/ai/subfolders.js";
import { S } from "../../core/state.js";
import { on } from "../../core/events.js";
import { leaveWaiting } from "../../core/waiting.js";
import { fmtClock, fmtDur, fmtSize, fmtTok, folderName, plural } from "../../lib/format.js";
import { clone } from "../../lib/util.js";
import { $, extBadge, h } from "../dom.js";
import { openEditor } from "../editor/editor.js";
import { renderCounts, setView } from "../shell.js";

/* The "Ask Claude about all" button: estimate first when it's more than a few requests. */
export function onAskAll() {
  if (S.ask) {
    stopAsk();
    return;
  }
  if (S.askPlan) {
    S.askPlan = null;
    renderAskHead();
    return;
  }
  const plan = planAsk(S.waiting.slice());
  if (plan.requests < 4) {
    askClaude(S.waiting.slice());
    return;
  }
  S.askPlan = plan;
  renderAskHead();
}
function renderAskHead() {
  const ask = $("#askAllBtn"),
    panel = $("#askPanel"),
    run = S.ask;
  $("#view-waiting").classList.toggle("asking", !!run);
  ask.hidden = (!S.waiting.length && !run) || (!!S.askPlan && !run); // the estimate has its own Start and Cancel
  ask.disabled = !S.sample;
  ask.classList.toggle("primary", !run && !S.askPlan);
  ask.textContent = run
    ? run.stopped
      ? "Stopping…"
      : "Stop"
    : S.askPlan
      ? "Cancel"
      : S.waiting.length > 1
        ? `Ask ${assistantName()} about all ${S.waiting.length}`
        : `Ask ${assistantName()}`;
  $("#view-waiting .sheet-head p").hidden = !S.waiting.length || !!run || !!S.askPlan;
  if (run && run.plan.requests > 1) {
    panel.hidden = false;
    paintProgress(panel, run);
    return;
  }
  if (S.askPlan && !run) {
    panel.hidden = false;
    panel.replaceChildren(...planView(S.askPlan));
    return;
  }
  panel.hidden = true;
  panel.replaceChildren();
}
function planView(p) {
  const stat = (big, small) => h("div", { class: "ap-stat" }, h("b", null, big), h("small", null, small));
  const how = [];
  if (p.pics)
    how.push(
      `${plural(p.pics, "PDF or picture", "PDFs and pictures")} go up to ${picsPerRequest()} per request, each with a picture of its page (about ${IMG_TOKENS.toLocaleString("en-US")} tokens each)`,
    );
  if (p.texts)
    how.push(
      `${plural(p.texts, p.pics ? "other file" : "file")} go up to ${PER_REQUEST} per request, with the start of their text or their archive list`,
    );
  const start = h(
    "button",
    {
      class: "btn primary",
      type: "button",
      onclick: () => {
        S.askPlan = null;
        askClaude(S.waiting.slice());
      },
    },
    `Start checking ${plural(p.jobs.length, "file")}`,
  );
  const cancel = h(
    "button",
    {
      class: "btn ghost",
      type: "button",
      onclick: () => {
        S.askPlan = null;
        renderAskHead();
      },
    },
    "Cancel",
  );
  return [
    h(
      "div",
      { class: "ap-stats" },
      stat(String(p.requests), p.requests === 1 ? `request to ${assistantName()}` : `requests to ${assistantName()}`),
      stat("~" + fmtTok(p.inTok), `tokens ${assistantName()} reads`),
      stat("~" + fmtTok(p.outTok), `tokens ${assistantName()} thinks and writes`),
      stat("~" + fmtDur(p.secs).replace("under a minute", "<1 min"), "one request at a time"),
    ),
    h("p", null, how.join("; ") + `. Model: ${p.model}.`),
    h(
      "p",
      { class: "ap-note" },
      `${usageNote()} ${assistantName()} doesn't tell Sorta the real token counts, so these are estimates; the time is corrected once the first answers arrive. Files are sorted as their answers come in, and you can stop at any point.`,
    ),
    h("div", { class: "ap-acts" }, start, cancel),
  ];
}
function paintProgress(panel, run) {
  if (!run.ui || !panel.contains(run.ui.bar)) {
    run.ui = { bar: h("i"), a: h("div", { class: "ap-line" }), b: h("div", { class: "ap-line sub" }) };
    panel.replaceChildren(h("div", { class: "ap-bar" }, run.ui.bar), run.ui.a, run.ui.b);
  }
  const p = run.plan;
  run.ui.bar.style.width = `${Math.min(100, (run.checked / Math.max(1, run.total)) * 100)}%`;
  run.ui.a.replaceChildren(
    h("b", null, `${run.checked} of ${run.total} checked`),
    ` · ${run.sorted} sorted · ${run.stayed} stay` +
      (run.moveErr ? ` · ${run.moveErr} couldn't be moved` : "") +
      (run.failed ? ` · ${run.failed} couldn't be checked` : "") +
      (run.unsure ? ` · ${run.unsure} still waiting` : ""),
  );
  const leftReq = Math.max(0, p.requests - run.req);
  const avg = run.reqMs.length
    ? run.reqMs.reduce((a, b) => a + b, 0) / run.reqMs.length / 1000
    : p.secs / Math.max(1, p.requests);
  run.ui.b.textContent =
    (run.stopped ? "Stopping… " : `Request ${Math.min(run.req + 1, p.requests)} of ${p.requests} · `) +
    `~${fmtTok(run.inTok + run.outTok)} tokens so far · ${fmtClock((Date.now() - run.t0) / 1000)}` +
    (leftReq && !run.stopped
      ? avg * leftReq < 60
        ? " · less than a minute left"
        : ` · about ${fmtDur(avg * leftReq)} left`
      : "");
}
// takes a sorted file's row out of the list without redrawing the rest
function dropWaitingRow(key) {
  for (const li of $("#waitingList").children)
    if (li.dataset.key === key) {
      li.classList.add("leaving");
      setTimeout(() => li.remove(), 300);
    }
}

// ------------------------------------------------------------------ waiting & activity
/* What a "Claude decides" check sends for this file (see digest and imageFor). */
function claudeSees(name, size) {
  const e = E.extOf(name),
    pics = S.images && S.mode === "app";
  if (/^(pdf|heic|heif|tif|tiff)$/.test(e))
    return pics ? `${assistantName()} sees the first page as a picture` : `${assistantName()} sees the name and size`;
  if (/^(png|jpg|jpeg|gif|webp)$/.test(e))
    return pics && size < 5 * 1048576
      ? `${assistantName()} sees the picture`
      : `${assistantName()} sees the name and size`;
  if (E.isArchiveName(name)) return `${assistantName()} sees the list of files inside`;
  if (["image", "video", "audio", "installer", "font"].includes(E.kindOf(name)))
    return `${assistantName()} sees the name and size`;
  return `${assistantName()} sees the start of the text`;
}
function waitingExample() {
  const p = E.PRESETS.find((x) => x.key === "invoices");
  const tryBtn = h("button", { class: "btn small", type: "button" }, "Try the Invoices rule");
  tryBtn.addEventListener("click", () => {
    setView("rules");
    openEditor(E.normalizeRule(clone(p.rule)).rule, { isNew: true });
  });
  return h(
    "li",
    { class: "example" },
    h(
      "p",
      { class: "example-intro" },
      `Nothing is waiting. A file lands here when it passes a rule's exact checks and the rule also asks ${assistantName()} a question. For example, a rule that files invoices: the extension is checked right away, but only ${assistantName()} can tell an invoice from any other PDF.`,
    ),
    h(
      "div",
      { class: "example-row", "aria-hidden": "true" },
      extBadge("invoice_INV-2041.pdf"),
      h(
        "div",
        { class: "meta" },
        h("b", null, "invoice_INV-2041.pdf"),
        h("small", null, "Downloads · 117 KB · rule “Invoices”"),
        h("span", { class: "q-chip" }, `${assistantName()} decides: Is this an invoice, a bill or a receipt?`),
        h("span", { class: "sees" }, `${assistantName()} sees the first page as a picture`),
      ),
      h(
        "div",
        { class: "acts" },
        h("button", { class: "btn small", type: "button", disabled: true, tabIndex: -1 }, "Ask"),
        h("button", { class: "btn small ghost", type: "button", disabled: true, tabIndex: -1 }, "Leave"),
      ),
    ),
    h(
      "div",
      { class: "example-foot" },
      h(
        "span",
        null,
        `Press Ask and ${assistantName()} answers yes or no. Yes moves it to invoices/2026, no leaves it where it is. ${assistantName()}'s reason shows in Activity.`,
      ),
      tryBtn,
    ),
  );
}

export function renderWaiting() {
  const ul = $("#waitingList");
  if (S.askPlan && !S.waiting.length) S.askPlan = null;
  renderAskHead(); // the empty state explains things instead of the header text
  renderCounts();
  if (!S.waiting.length) {
    ul.replaceChildren(waitingExample());
    return;
  }
  ul.replaceChildren(
    ...S.waiting.map((w, i) => {
      const rule = S.rules.find((r) => r.id === w.ruleId);
      const qs = rule ? E.aiQuestions(rule) : [];
      const cl = rule && rule.action.classify;
      const catNames = cl ? subfoldersFor(rule).map((c) => c.name) : [];
      return h(
        "li",
        { style: `--i:${i}`, "data-key": w.key },
        extBadge(w.name),
        h(
          "div",
          { class: "meta" },
          h("b", null, w.name),
          h("small", null, `${folderName(w.folder)} · ${fmtSize(w.size)} · rule “${rule ? rule.name : "removed"}”`),
          qs[0]
            ? h(
                "span",
                { class: "q-chip", title: qs.join("\n") },
                `${assistantName()} decides: ` + qs[0] + (qs.length > 1 ? ` (+${qs.length - 1})` : ""),
              )
            : null,
          cl
            ? h(
                "span",
                { class: "q-chip cat", title: catNames.concat(cl.other).join("\n") },
                `${assistantName()} picks the subfolder of ${rule.action.to.split("{category}")[0].replace(/\/+$/, "") || folderName(rule.folder)}: ` +
                  (catNames.length
                    ? catNames.slice(0, 4).join(", ") +
                      (catNames.length > 4 ? ` +${catNames.length - 4}` : "") +
                      (cl.grow ? " or a new one" : `, ${cl.other}`)
                    : "it names them itself"),
              )
            : null,
          rule && E.needsTitle(rule)
            ? h("span", { class: "q-chip cat" }, `${assistantName()} gives it a clear name`)
            : null,
          h("span", { class: "sees" }, claudeSees(w.name, w.size)),
        ),
        h(
          "div",
          { class: "acts" },
          h(
            "button",
            {
              class: "btn small",
              type: "button",
              onclick: (e) => {
                if (S.ask) return;
                const b = e.currentTarget;
                b.classList.add("busy");
                askClaude([w]).finally(() => b.classList.remove("busy"));
              },
            },
            "Ask",
          ),
          h(
            "button",
            {
              class: "btn small ghost",
              type: "button",
              title: "Leave it where it is",
              onclick: () => leaveWaiting(w),
            },
            "Leave",
          ),
        ),
      );
    }),
  );
}

/* The run of questions to the AI, as the core reports it: the header and the progress panel follow
   each request; the elapsed time ticks every second while a multi-request run is under way. */
let progressTimer = 0;
export function bindWaiting() {
  on("ask", ({ run }) => {
    clearInterval(progressTimer);
    if (!run.done && run.plan.requests > 1)
      progressTimer = setInterval(() => {
        if (S.ask === run) paintProgress($("#askPanel"), run);
      }, 1000);
    if (run.done) renderWaiting();
    else renderAskHead();
  });
  on("settled", ({ key }) => dropWaitingRow(key));
}
