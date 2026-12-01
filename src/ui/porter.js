/* The Export and Import dialogs. */
import { exportJson, importRules } from "../core/porter.js";
import { S } from "../core/state.js";
import { save } from "../core/store.js";
import { updateTray } from "./desktop-shell.js";
import { $, h } from "./dom.js";
import { closeHelper } from "./helper.js";
import { renderAll } from "./shell.js";
import { toast } from "./toast.js";

export function openPorter(mode) {
  const modal = $("#helper");
  modal.hidden = false;
  const scrim = h("div", { class: "scrim on" });
  scrim.addEventListener("click", closeHelper);
  const app = S.mode === "app" && S.io.saveDialog;
  const ta = h("textarea", {
    class: "field mono porter-text",
    id: "porterText",
    rows: 12,
    spellcheck: "false",
    "aria-label": mode === "export" ? "Exported rules" : "Rules to import",
  });
  const note = h("p", { class: "composer-note", hidden: true });
  const row = h("div", { class: "row" }, h("span", { class: "spacer" }));
  if (mode === "export") {
    ta.value = exportJson();
    ta.readOnly = true;
    const copy = h("button", { class: "btn", type: "button" }, "Copy");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(ta.value);
        copy.textContent = "Copied";
        setTimeout(() => (copy.textContent = "Copy"), 1500);
      } catch {
        ta.focus();
        ta.select();
        note.hidden = false;
        note.textContent = "Press ⌘C to copy the selected text.";
      }
    });
    row.append(copy);
    if (app)
      row.append(
        h(
          "button",
          {
            class: "btn primary",
            type: "button",
            onclick: async () => {
              const p = await S.io.saveDialog("Sorta rules.json").catch(() => "");
              if (!p) return;
              try {
                await S.io.writeText(p, ta.value);
                toast(`Saved ${S.rules.length} rules to ${S.io.pretty(p)}`);
                closeHelper();
              } catch (e) {
                note.hidden = false;
                note.className = "composer-note err";
                note.textContent = e.message;
              }
            },
          },
          "Save as file…",
        ),
      );
  } else {
    ta.placeholder = "Paste rules exported from Sorta";
    if (app)
      row.append(
        h(
          "button",
          {
            class: "btn",
            type: "button",
            onclick: async () => {
              const p = await S.io.openDialog().catch(() => "");
              if (!p) return;
              try {
                ta.value = await S.io.readText(p);
              } catch (e) {
                note.hidden = false;
                note.className = "composer-note err";
                note.textContent = e.message;
              }
            },
          },
          "Choose file…",
        ),
      );
    row.append(
      h(
        "button",
        {
          class: "btn primary",
          type: "button",
          onclick: () => {
            try {
              const { added, bad } = importRules(ta.value);
              if (!added.length)
                throw new Error(bad.length ? "None of those rules could be used." : "There are no rules in that text.");
              save();
              closeHelper();
              renderAll();
              updateTray();
              toast(
                `Imported ${added.length} rule${added.length > 1 ? "s" : ""}. They're off until you turn them on.${bad.length ? ` Skipped ${bad.length}.` : ""}`,
              );
            } catch (e) {
              note.hidden = false;
              note.className = "composer-note err";
              note.textContent = e.message;
            }
          },
        },
        "Import",
      ),
    );
  }
  row.prepend(h("button", { class: "btn ghost", type: "button", onclick: closeHelper }, "Close"));
  const card = h(
    "div",
    { class: "modal-card", role: "dialog", "aria-modal": "true", "aria-labelledby": "porterTitle" },
    h(
      "div",
      { class: "modal-head" },
      h(
        "h2",
        { id: "porterTitle" },
        mode === "export" ? `Export ${S.rules.length} rule${S.rules.length === 1 ? "" : "s"}` : "Import rules",
      ),
      h(
        "p",
        null,
        mode === "export"
          ? "A copy of your rules as text: keep it as a backup or import it on another Mac. Sorting history isn't included."
          : "Imported rules are added below yours and stay off until you turn them on.",
      ),
    ),
    h("div", { class: "modal-body" }, ta),
    h("div", { class: "modal-foot" }, note, row),
  );
  modal.replaceChildren(scrim, card);
  (mode === "export" ? ta : ta).focus();
}
