/* The rule box: drafting from words, adding a watched folder. */
import * as E from "../engine/index.js";
import { draftRule } from "../core/ai/draft.js";
import { assistantName, claudeError } from "../core/ai/options.js";
import { S } from "../core/state.js";
import { save } from "../core/store.js";
import { folderName } from "../lib/format.js";
import { $, h } from "./dom.js";
import { ED, closeEditor, openEditor, openPending } from "./editor/editor.js";
import { renderComposerFolders, renderFolders } from "./sidebar.js";
import { toast } from "./toast.js";

// ------------------------------------------------------------------ composer & static wiring
export async function onDraft() {
  const ta = $("#prompt"),
    note = $("#composerNote");
  const text = ta.value.trim();
  note.hidden = true;
  note.classList.remove("err");
  if (!text) {
    ta.focus();
    note.hidden = false;
    note.textContent = "Describe which files to catch and where they go, or pick one of the examples below.";
    return;
  }
  if (!S.sample) {
    note.hidden = false;
    note.classList.add("err");
    note.textContent = `${assistantName()} isn't available in this window. Use Build by hand instead.`;
    return;
  }
  if (!S.ready) return;
  const btn = $("#draftBtn");
  btn.classList.add("busy");
  openPending(text);
  try {
    const res = await draftRule(text, $("#composerFolder").value || "~/Downloads");
    if (!ED.open) return;
    openEditor(res.rule, { isNew: true, notes: res.notes, unsure: res.unsure, dropped: res.dropped, pop: true });
  } catch (e) {
    closeEditor();
    const msg = claudeError(e);
    if (msg) {
      note.hidden = false;
      note.classList.add("err");
      note.textContent = msg;
    }
  } finally {
    btn.classList.remove("busy");
  }
}

export function addFolderFlow() {
  if (S.mode === "app" && S.io.platform === "darwin") {
    S.io
      .chooseFolder()
      .then((p) => {
        if (p) addWatched(p);
      })
      .catch((e) => toast(e.message, { err: true }));
    return;
  }
  const btn = $("#addFolderBtn");
  const inp = h("input", { class: "field mono", placeholder: "~/Documents/Inbox", "aria-label": "Folder path" });
  const form = h(
    "form",
    { style: "display:flex;gap:6px;margin-top:4px" },
    inp,
    h("button", { class: "btn small", type: "submit" }, "Add"),
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const p = E.normalizeFolder(inp.value);
    if (!(await S.io.exists(p).catch(() => false))) {
      toast(`Can't find ${p}`, { err: true });
      return;
    }
    form.replaceWith(btn);
    addWatched(p);
  });
  btn.replaceWith(form);
  inp.focus();
}
function addWatched(p) {
  p = E.normalizeFolder(p);
  if (!S.settings.watched.includes(p)) S.settings.watched.push(p);
  save();
  renderFolders();
  renderComposerFolders();
  $("#composerFolder").value = p;
  toast(`Added ${folderName(p)}. Write a rule for it to start sorting.`);
}
