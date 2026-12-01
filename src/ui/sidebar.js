/* The watched folders in the sidebar, and the folder pickers. */
import { watchedFolders } from "../core/folders.js";
import { S } from "../core/state.js";
import { folderName } from "../lib/format.js";
import { uniq } from "../lib/util.js";
import { $, h } from "./dom.js";
import { setView } from "./shell.js";

export function renderFolders(first) {
  const ul = $("#folderList");
  ul.replaceChildren(
    ...watchedFolders().map((f, i) => {
      const rules = S.rules.filter((r) => r.folder === f);
      const on = rules.some((r) => r.on);
      const err = S.folderErr[f];
      const li = h(
        "li",
        {
          class: "folder " + (err ? "err" : S.paused && on ? "paused" : on ? "watching" : ""),
          "data-folder": f,
          style: `--i:${i}` + (first ? "" : ";animation:none"),
          title: err ? "Can't open this folder: " + err : on ? `Watching ${f}` : `${f}: no rules are on`,
        },
        h("span", { class: "pulse" }),
        h("span", null, h("b", null, folderName(f)), h("small", null, err ? "Can't open" : f)),
        h("span", { class: "n" }, rules.length ? rules.length + (rules.length === 1 ? " rule" : " rules") : ""),
      );
      li.addEventListener("click", () => {
        $("#composerFolder").value = f;
        setView("rules");
        $("#prompt").focus();
      });
      return li;
    }),
  );
}

function standardFolders() {
  return ["~/Downloads", "~/Desktop", "~/Documents", "~/Pictures"];
}
export function folderOptions(selected) {
  return uniq([...watchedFolders(), ...standardFolders(), selected].filter(Boolean)).map((f) =>
    h("option", { value: f, selected: f === selected }, folderName(f) + "  ·  " + f),
  );
}
export function renderComposerFolders() {
  const sel = $("#composerFolder");
  const cur = sel.value || watchedFolders()[0] || "~/Downloads";
  sel.replaceChildren(...folderOptions(cur));
  sel.value = cur;
}
