/* The window's frame: views, counts, the pause button, the AI's name, static wiring. */
import { assistantName } from "../core/ai/options.js";
import * as E from "../engine/index.js";
import { S } from "../core/state.js";
import { save } from "../core/store.js";
import { tick, togglePause } from "../core/watcher.js";
import { addFolderFlow, onDraft } from "./composer.js";
import { autosize, micToggle, renderMic } from "./dictation.js";
import { $, $$, ICON, svg } from "./dom.js";
import { ED, closeEditor, openEditor } from "./editor/editor.js";
import { closeHelper, openHelper } from "./helper.js";
import { openPorter } from "./porter.js";
import { renderComposerFolders, renderFolders } from "./sidebar.js";
import { setStatus } from "./toast.js";
import { renderActivity } from "./views/activity.js";
import { renderReport } from "./views/report.js";
import { renderPresets, renderRack } from "./views/rules.js";
import { renderSettings } from "./views/settings.js";
import { onAskAll, renderWaiting } from "./views/waiting.js";

export function applyAiName() {
  E.setAiName(assistantName());
  for (const el of $$(".ai-name")) el.textContent = assistantName();
}

// ------------------------------------------------------------------ views
const VIEW_TITLES = {
  rules: "Rules",
  get waiting() {
    return `Waiting for ${assistantName()}`;
  },
  activity: "Activity",
  report: "Folder report",
  settings: "Settings",
};
export function setView(v) {
  S.view = v;
  for (const b of $$("#views .view-btn")) b.classList.toggle("is-on", b.dataset.view === v);
  for (const k of Object.keys(VIEW_TITLES)) {
    const el = $("#view-" + k);
    el.hidden = k !== v;
    if (k === v) {
      el.classList.remove("enter");
      void el.offsetWidth;
      el.classList.add("enter");
    }
  }
  $("#viewTitle").textContent = VIEW_TITLES[v];
  if (v === "waiting") renderWaiting();
  if (v === "activity") renderActivity();
  if (v === "settings") renderSettings();
  if (v === "report") renderReport();
  if (v === "rules") renderRack();
  renderSub();
  $("#benchScroll").scrollTop = 0;
}
function renderSub() {
  const on = S.rules.filter((r) => r.on).length;
  const sub = {
    rules: S.rules.length ? `${on} of ${S.rules.length} on` : "",
    waiting: S.waiting.length ? `${S.waiting.length} file${S.waiting.length > 1 ? "s" : ""}` : "",
    activity: "",
    settings: "",
  }[S.view];
  $("#viewSub").textContent = sub || "";
}

export function renderAll(first) {
  renderFolders(first);
  renderComposerFolders();
  renderPresets();
  renderRack(first);
  renderCounts();
  renderPause();
  renderMic();
  renderSub();
}
export function renderCounts() {
  $("#cRules").textContent = S.rules.length || "";
  $("#cWaiting").textContent = S.waiting.length || "";
  const today = S.activity.filter((a) => a.op !== "error" && !a.undone && Date.now() - a.t < 864e5).length;
  $("#cActivity").textContent = today || "";
  renderSub();
}
export function renderPause() {
  const b = $("#pauseBtn");
  b.replaceChildren(svg(S.paused ? ICON.play : ICON.pause), S.paused ? "Resume watching" : "Pause watching");
  if (S.paused) setStatus("Paused");
}

export function wireStatic() {
  for (const b of $$("#views .view-btn")) b.addEventListener("click", () => setView(b.dataset.view));
  $("#pauseBtn").addEventListener("click", togglePause);
  $("#draftBtn").addEventListener("click", onDraft);
  $("#manualBtn").addEventListener("click", () => {
    const f = $("#composerFolder").value || "~/Downloads";
    openEditor(
      {
        id: E.newId(),
        name: "",
        on: false,
        folder: f,
        when: [{ type: "ext", values: [] }],
        action: { op: "move", to: "", rename: "" },
        sorted: 0,
        createdAt: Date.now(),
        source: "manual",
      },
      { isNew: true },
    );
  });
  $("#helperBtn").addEventListener("click", () => {
    if (S.ready) openHelper();
  });
  $("#micBtn").addEventListener("click", () => {
    if (S.ready) micToggle();
  });
  $("#addFolderBtn").addEventListener("click", addFolderFlow);
  $("#askAllBtn").addEventListener("click", onAskAll);
  $("#clearActivityBtn").addEventListener("click", () => {
    if (S.actTab === "arrivals") S.arrivals = [];
    else S.activity = [];
    save();
    renderActivity();
  });
  for (const b of $$("#view-activity .seg button"))
    b.addEventListener("click", () => {
      S.actTab = b.dataset.tab;
      renderActivity();
    });
  // a file dropped anywhere but a drop zone must not open in the window
  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", (e) => {
    if (!e.target.closest || !e.target.closest(".dropzone")) e.preventDefault();
  });
  $("#exportBtn").addEventListener("click", () => openPorter("export"));
  $("#importBtn").addEventListener("click", () => openPorter("import"));
  $("#scrim").addEventListener("click", closeEditor);
  const ta = $("#prompt");
  ta.addEventListener("input", () => autosize(ta));
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      onDraft();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!$("#helper").hidden) closeHelper();
      else if (ED.open) closeEditor();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) tick();
  });
}
