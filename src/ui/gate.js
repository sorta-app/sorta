/* The first screen: asking for access to files. */
import { assistantName } from "../core/ai/options.js";
import { S } from "../core/state.js";
import { startApp } from "../main.js";
import { $, h } from "./dom.js";
import { drawMark } from "./icon.js";

// ------------------------------------------------------------------ permission gate
export function showGate(state) {
  const gate = $("#gate");
  gate.hidden = false;
  gate.replaceChildren();
  const c = h("canvas", { width: 112, height: 112 });
  drawMark(c, 112);
  const denied = state === "denied",
    unavailable = state === "unavailable";
  const btn = h("button", { class: "btn primary", type: "button" }, denied ? "Open Permissions" : "Allow access");
  const note = h("p", { class: "composer-note", hidden: true });
  btn.addEventListener("click", async () => {
    try {
      if (denied) {
        await S.desktop.permissions.manage();
      } else {
        await S.desktop.permissions.request(["full-access", "notifications", "menu-bar"]);
      }
      const st = await S.desktop.permissions.state("full-access");
      if (st === "granted") await startApp();
      else {
        note.hidden = false;
        note.textContent =
          st === "denied"
            ? "Sorta needs access to your files to sort them. You can turn it on in Permissions."
            : "Access wasn't granted yet. Try again in a moment.";
      }
    } catch (e) {
      note.hidden = false;
      note.textContent = e.message;
    }
  });
  gate.append(
    h(
      "div",
      { class: "gate-card" },
      c,
      h("h1", null, "Let Sorta look after your folders"),
      h(
        "p",
        null,
        "Sorta watches the folders you choose and moves new files into subfolders of the same folder, following rules you write in plain words.",
      ),
      h(
        "ul",
        null,
        h(
          "li",
          null,
          "It reads file names, and for smart rules the start of a file or the list of what's inside an archive.",
        ),
        h("li", null, "It never moves anything outside the folder it watches. Every move is listed with an Undo."),
        h(
          "li",
          null,
          `${assistantName()} reads a file only when a rule asks it to, and only after you press Ask ${assistantName()}.`,
        ),
      ),
      unavailable
        ? h(
            "p",
            null,
            "Your Claude desktop app didn't offer file access for this app. Check that you're signed in to the right organization, then reopen Sorta.",
          )
        : null,
      h("div", { class: "row" }, btn),
      note,
    ),
  );
}
