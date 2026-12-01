/* “Help me target files”: pick files, and the AI writes the request. */
import * as E from "../engine/index.js";
import { suggestPrompt } from "../core/ai/draft.js";
import { assistantName, claudeError } from "../core/ai/options.js";
import { isCandidate } from "../core/folders.js";
import { entryOf } from "../core/routing.js";
import { S } from "../core/state.js";
import { fmtAgo, fmtSize } from "../lib/format.js";
import { typeInto } from "./dictation.js";
import { $, ICON, extBadge, h, reduceMotion, svg } from "./dom.js";
import { folderOptions } from "./sidebar.js";
import { toast } from "./toast.js";

// ------------------------------------------------------------------ helper modal
export async function openHelper(o = {}) {
  const modal = $("#helper");
  const folder = o.folder || $("#composerFolder").value || "~/Downloads";
  const st = { folder, files: [], picked: new Set(), q: "" };
  let preselect = o.pick || [];
  modal.hidden = false;
  const scrim = h("div", { class: "scrim on" });
  scrim.addEventListener("click", closeHelper);
  const folderSel = h("select", { class: "field", "aria-label": "Folder" }, ...folderOptions(folder));
  const search = h("input", {
    class: "field",
    type: "search",
    placeholder: "Filter by name or extension",
    "aria-label": "Filter files",
  });
  const list = h("ul", { class: "pick" }, h("li", { class: "empty-row" }, "Loading files…"));
  const dest = h("input", {
    class: "field mono",
    placeholder: "feeds (optional)",
    "aria-label": "Destination subfolder",
  });
  const count = h("span", { class: "where" }, "None picked");
  const go = h("button", { class: "btn primary", type: "button", disabled: true }, svg(ICON.spark), "Write the prompt");
  const result = h("div");
  const card = h(
    "div",
    { class: "modal-card", role: "dialog", "aria-modal": "true", "aria-labelledby": "helperTitle" },
    h(
      "div",
      { class: "modal-head" },
      h("h2", { id: "helperTitle" }, "Pick files the rule should catch"),
      h(
        "p",
        null,
        `${assistantName()} compares them with the other files in the folder and writes a prompt that targets them with exact checks.`,
      ),
    ),
    h("div", { class: "modal-tools" }, folderSel, search),
    list,
    h(
      "div",
      { class: "modal-foot" },
      result,
      h(
        "div",
        { class: "row" },
        h("div", { class: "dest" }, h("span", { class: "where" }, "Put them in"), dest),
        count,
        h("button", { class: "btn ghost", type: "button", onclick: closeHelper }, "Cancel"),
        go,
      ),
    ),
  );
  modal.replaceChildren(scrim, card);
  if (!S.sample) {
    go.disabled = true;
    go.title = `${assistantName()} isn't available here`;
  }

  const load = async () => {
    list.replaceChildren(h("li", { class: "empty-row" }, "Loading files…"));
    try {
      const entries = (await S.io.list(st.folder)).filter(isCandidate).slice(0, 400);
      st.files = (
        await Promise.all(
          entries.map(async (e) => {
            try {
              return entryOf(e.name, await S.io.stat(E.joinPath(S.io.expand(st.folder), e.name)));
            } catch {
              return null;
            }
          }),
        )
      )
        .filter(Boolean)
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
    } catch (e) {
      st.files = [];
      list.replaceChildren(h("li", { class: "empty-row" }, `Can't open ${st.folder}: ${e.message}`));
      return;
    }
    st.picked.clear();
    for (const n of preselect) if (st.files.some((f) => f.name === n)) st.picked.add(n);
    preselect = [];
    draw();
  };
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const shown = st.files.filter((f) => !q || f.name.toLowerCase().includes(q));
    if (!shown.length) {
      list.replaceChildren(
        h(
          "li",
          { class: "empty-row" },
          st.files.length ? "No file matches the filter." : "This folder has no files at the top level.",
        ),
      );
    } else
      list.replaceChildren(
        ...shown.map((f, i) => {
          const cb = h("input", { type: "checkbox", checked: st.picked.has(f.name) });
          cb.addEventListener("change", () => {
            if (cb.checked) st.picked.add(f.name);
            else st.picked.delete(f.name);
            upd();
          });
          return h(
            "li",
            { style: `--i:${i}` },
            h(
              "label",
              null,
              cb,
              extBadge(f.name),
              h("b", null, f.name),
              h("small", null, `${fmtSize(f.size)} · ${fmtAgo(f.mtimeMs)}`),
            ),
          );
        }),
      );
    upd();
  };
  const upd = () => {
    const n = st.picked.size;
    count.textContent = n ? `${n} picked` : "None picked";
    go.disabled = !n || !S.sample;
  };
  folderSel.addEventListener("change", () => {
    st.folder = folderSel.value;
    result.replaceChildren();
    load();
  });
  search.addEventListener("input", draw);
  go.addEventListener("click", async () => {
    go.classList.add("busy");
    try {
      const picked = st.files.filter((f) => st.picked.has(f.name));
      const others = st.files.filter((f) => !st.picked.has(f.name));
      const out = await suggestPrompt(st.folder, picked, others, dest.value.trim());
      const text = String(out?.prompt || "").trim();
      if (!text)
        throw new Error(`${assistantName()} didn't suggest a prompt. Try picking files that have more in common.`);
      const use = h("button", { class: "btn primary", type: "button" }, "Use this prompt");
      use.addEventListener("click", async () => {
        closeHelper();
        $("#composerFolder").value = st.folder;
        const ta = $("#prompt");
        ta.value = "";
        ta.setSelectionRange(0, 0);
        await typeInto(ta, text);
        const db = $("#draftBtn");
        if (!reduceMotion)
          db.animate(
            [
              { boxShadow: "0 0 0 0 var(--accent-soft)" },
              { boxShadow: "0 0 0 8px var(--accent-soft)" },
              { boxShadow: "0 0 0 0 var(--accent-soft)" },
            ],
            { duration: 1200, iterations: 2 },
          );
        db.focus();
      });
      result.replaceChildren(
        h(
          "div",
          { class: "suggest" },
          h("q", null, text),
          out?.why ? h("p", null, String(out.why)) : null,
          h("div", { class: "row" }, use),
        ),
      );
    } catch (e) {
      toast(claudeError(e) || e.message, { err: true });
    } finally {
      go.classList.remove("busy");
    }
  });
  await load();
  search.focus();
}
export function closeHelper() {
  const m = $("#helper");
  m.hidden = true;
  m.replaceChildren();
}
