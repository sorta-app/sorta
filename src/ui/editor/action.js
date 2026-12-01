/* The editor's Then section, and changing a rule with the AI. */
import * as E from "../../engine/index.js";
import { draftRule } from "../../core/ai/draft.js";
import { assistantName, claudeError } from "../../core/ai/options.js";
import { memForget, memKey, memLabel, memScanRule, memShown } from "../../core/ai/subfolders.js";
import { folderName, plural } from "../../lib/format.js";
import { clone } from "../../lib/util.js";
import { $, $$, ICON, h, svg } from "../dom.js";
import { runDry } from "./dry-run.js";
import { ED, changed, renderEditor } from "./editor.js";
import { toast } from "../toast.js";

export function thenEl() {
  return h("div", { class: "dr-sec", id: "edThen" });
}
function check(id, label, checked, onSet, hint) {
  const cb = h("input", { type: "checkbox", id, checked: !!checked });
  cb.addEventListener("change", () => onSet(cb.checked));
  return h("div", { class: "check" }, cb, h("label", { for: id }, label, hint ? h("small", null, hint) : null));
}
export function renderThen() {
  const box = $("#edThen");
  if (!box) return;
  const r = ED.rule,
    a = r.action;
  a.fields = a.fields || [];
  const op = h(
    "select",
    { class: "field", id: "edOp" },
    h("option", { value: "move", selected: a.op === "move" }, "Move it"),
    h("option", { value: "copy", selected: a.op === "copy" }, "Copy it"),
    h("option", { value: "trash", selected: a.op === "trash" }, "Move it to the Trash"),
  );
  op.addEventListener("change", () => {
    a.op = op.value;
    renderThen();
    changed();
  });
  const grid = h("div", { class: "then" }, h("label", { class: "lbl", for: "edOp" }, "Action"), op);
  if (a.op === "trash") {
    grid.append(
      h("span"),
      h(
        "p",
        { class: "hint", style: "margin:0" },
        "Files go to the Trash, where you can still get them back. Undo works while they're there.",
      ),
    );
    box.replaceChildren(h("h3", null, "Then"), grid);
    return;
  }
  const to = h("input", { class: "field mono", id: "edTo", value: a.to, placeholder: "feeds" });
  to.addEventListener("input", () => {
    a.to = to.value;
    changed();
  });
  to.addEventListener("change", () => {
    if (a.classify) memScanRule({ folder: r.folder, action: a }).then(() => renderThen());
  });
  to.addEventListener("focus", () => {
    ED.focusTok = to;
  });
  const rename = h("input", {
    class: "field mono",
    id: "edRename",
    value: a.rename || "",
    placeholder: "Keep the original name",
  });
  rename.addEventListener("input", () => {
    a.rename = rename.value;
    changed();
  });
  rename.addEventListener("focus", () => {
    ED.focusTok = rename;
  });
  const toks = [
    "{title}",
    "{name}",
    "{date}",
    "{year}",
    "{month}",
    "{day}",
    "{source}",
    ...(a.classify ? ["{category}"] : []),
    ...a.fields.filter((f) => f.name).map((f) => "{" + f.name + "}"),
  ];
  const tokens = h(
    "div",
    { class: "tokens" },
    ...toks.map((t) =>
      h(
        "button",
        {
          type: "button",
          title:
            t === "{source}"
              ? "The site it was downloaded from"
              : t === "{category}"
                ? `The subfolder ${assistantName()} picks`
                : t === "{title}"
                  ? `A clear name ${assistantName()} gives the file`
                  : "",
          onmousedown: (e) => e.preventDefault(),
          onclick: () => {
            const f = ED.focusTok || rename;
            const s = f.selectionStart ?? f.value.length;
            f.value = f.value.slice(0, s) + t + f.value.slice(f.selectionEnd ?? s);
            f.dispatchEvent(new Event("input"));
            f.focus();
            f.setSelectionRange(s + t.length, s + t.length);
          },
        },
        t,
      ),
    ),
  );
  const conflict = h(
    "select",
    { class: "field", id: "edConflict" },
    h(
      "option",
      { value: "keep", selected: a.onConflict !== "replace" && a.onConflict !== "skip" },
      "Keep both (add a number)",
    ),
    h(
      "option",
      { value: "replace", selected: a.onConflict === "replace" },
      "Replace the older file (it goes to the Trash)",
    ),
    h("option", { value: "skip", selected: a.onConflict === "skip" }, "Leave the new file where it is"),
  );
  conflict.addEventListener("change", () => {
    a.onConflict = conflict.value;
    changed();
  });
  // values read from the file
  const fieldRows = a.fields.map((f, i) => {
    const nm = h("input", {
      class: "field mono",
      value: f.name || "",
      placeholder: "shop",
      "aria-label": "Value name",
      style: "max-width:110px",
    });
    nm.addEventListener("input", () => {
      f.name = nm.value.trim().toLowerCase();
      changed();
    });
    nm.addEventListener("change", () => renderThen());
    const from = h(
      "select",
      { class: "field narrow", "aria-label": "Read from" },
      h("option", { value: "name", selected: f.from !== "text" }, "from the name"),
      h("option", { value: "text", selected: f.from === "text" }, "from the text"),
    );
    from.addEventListener("change", () => {
      f.from = from.value;
      changed();
    });
    const pat = h("input", {
      class: "field mono",
      value: f.pattern || "",
      placeholder: f.from === "text" ? "<name>([^<]+)</name>" : "^([A-Za-z]+)_",
      "aria-label": "Pattern",
    });
    pat.addEventListener("input", () => {
      f.pattern = pat.value;
      changed();
    });
    const rm = h(
      "button",
      {
        class: "btn ghost icon",
        type: "button",
        "aria-label": "Remove value",
        onclick: () => {
          a.fields.splice(i, 1);
          renderThen();
          changed();
        },
      },
      svg(ICON.x),
    );
    return h("div", { class: "field-row" }, nm, from, pat, rm);
  });
  const addField = h(
    "button",
    {
      class: "btn small ghost",
      type: "button",
      onclick: () => {
        a.fields.push({ name: "", from: "name", pattern: "" });
        renderThen();
      },
    },
    "+ Value from the file",
  );
  // Claude picks a subfolder for each file
  const cl = a.classify;
  const setClassify = (v) => {
    if (v) {
      a.classify = ED.lastClassify || { categories: [], other: "other", grow: false };
      if (!/\{category\}/.test(a.to || ""))
        a.to = (a.to || "").trim() ? a.to.trim().replace(/\/+$/, "") + "/{category}" : "{category}";
    } else {
      ED.lastClassify = a.classify;
      a.classify = null;
      a.to = (a.to || "").replace(/\/?\{category\}/g, "");
    }
    renderThen();
    changed();
  };
  let catBox = null;
  if (cl) {
    const named = cl.categories.filter((c) => (c.name || "").trim()).length;
    const rows = cl.categories.map((c, i) => {
      const nm = h("input", {
        class: "field mono",
        value: c.name || "",
        placeholder: i ? "receipts" : "invoices",
        "aria-label": "Subfolder name",
        style: "max-width:170px",
      });
      nm.addEventListener("input", () => {
        c.name = nm.value;
        changed();
      });
      nm.addEventListener("change", () => renderThen());
      const hint = h("input", {
        class: "field",
        value: c.hint || "",
        placeholder: `What goes here (optional, helps ${assistantName()})`,
        "aria-label": `What goes in ${c.name || "this subfolder"}`,
      });
      hint.addEventListener("input", () => {
        c.hint = hint.value;
        changed();
      });
      const drop = h(
        "button",
        {
          class: "btn ghost icon",
          type: "button",
          "aria-label": `Remove ${c.name || "subfolder"}`,
          onclick: () => {
            cl.categories.splice(i, 1);
            renderThen();
            changed();
          },
        },
        svg(ICON.x),
      );
      return h("div", { class: "field-row" }, nm, hint, drop);
    });
    const add = h(
      "button",
      {
        class: "btn small ghost",
        type: "button",
        onclick: () => {
          cl.categories.push({ name: "", hint: "" });
          renderThen();
          const ins = $$("#edThen .cat-list .field-row input.mono");
          if (ins.length > 1) ins[ins.length - 2].focus();
        },
      },
      "+ Subfolder",
    );
    const other = h("input", {
      class: "field mono",
      value: cl.other || "other",
      "aria-label": "Subfolder for files that fit none",
      style: "max-width:170px",
    });
    other.addEventListener("input", () => {
      cl.other = other.value;
      changed();
    });
    const mk = memKey({ action: a });
    const mem = memShown(mk).filter((x) => !cl.categories.some((y) => E.catNorm(y.name) === E.catNorm(x.name)));
    const memBox = mem.length
      ? h(
          "div",
          { class: "mem-box" },
          h(
            "span",
            { class: "mem-head" },
            `Sorta already knows ${plural(mem.length, "subfolder")} of ${memLabel(mk)}, and ${assistantName()} uses them too:`,
          ),
          h(
            "div",
            { class: "mem-chips" },
            ...mem.map((x) =>
              h(
                "span",
                {
                  class: "mem-chip" + (x.disk ? " disk" : ""),
                  title: (x.hint || "") + (x.disk ? (x.hint ? "\n" : "") + "Found on disk" : ""),
                },
                x.name,
                x.n ? h("small", null, String(x.n)) : null,
                h(
                  "button",
                  {
                    type: "button",
                    "aria-label": `Forget ${x.name}`,
                    title: "Forget it (the folder on disk stays)",
                    onclick: () => {
                      memForget(mk, x.name);
                      renderThen();
                    },
                  },
                  "×",
                ),
              ),
            ),
          ),
        )
      : null;
    catBox = h(
      "div",
      { class: "fields-list cat-list" },
      memBox,
      ...rows,
      add,
      h("div", { class: "field-row other-row" }, h("span", null, "If none fits"), other),
      named || mem.length
        ? check(
            "edGrow",
            `${assistantName()} may add a new subfolder when none fits`,
            cl.grow,
            (v) => {
              cl.grow = v;
              changed();
            },
            "Sorta remembers new ones with what goes in them, so similar files keep landing together, in any rule that sorts into the same folder.",
          )
        : null,
      h(
        "p",
        { class: "hint" },
        named || mem.length
          ? "{category} in “Into” marks where the subfolder goes, so docs/{category}/{year} works too."
          : `With none listed, ${assistantName()} names them itself, and Sorta remembers them for every rule that sorts into the same folder. {category} in “Into” marks where they go.`,
      ),
    );
  }
  grid.append(
    ...[
      h("label", { class: "lbl", for: "edTo" }, "Into"),
      h("div", { class: "prefixed" }, h("span", { id: "edToPrefix" }, folderName(r.folder) + "/"), to),
      h("span"),
      check(
        "edMkdir",
        "Create the folder if it doesn't exist",
        a.mkdir !== false,
        (v) => {
          a.mkdir = v;
          changed();
        },
        "Off: files wait in place until you create it.",
      ),
      h("span"),
      check(
        "edClassify",
        `${assistantName()} sorts them into subfolders`,
        !!cl,
        setClassify,
        `${assistantName()} reads each file and picks the subfolder that fits. Files wait in “Waiting for ${assistantName()}” until you press Ask.`,
      ),
      cl ? h("label", { class: "lbl" }, "Subfolders") : null,
      catBox,
      h("label", { class: "lbl", for: "edRename" }, "Rename to"),
      rename,
      tokens,
      h("span"),
      check(
        "edTitle",
        `${assistantName()} gives it a clear name`,
        /\{title\}/.test(a.rename || ""),
        (v) => {
          if (v)
            a.rename = (a.rename || "").trim()
              ? /\{title\}/.test(a.rename)
                ? a.rename
                : a.rename.trim() + " {title}"
              : "{title}";
          else a.rename = (a.rename || "").replace(/\s*\{title\}\s*/g, " ").trim();
          renderThen();
          changed();
        },
        `Like “2025-03 Invoice Acme Corp” instead of scan_0034.pdf, in the language of the document. {title} in “Rename to” marks where it goes. The file waits for ${assistantName()} like any “${assistantName()} decides” check.`,
      ),
      h("label", { class: "lbl" }, "Values"),
      h(
        "div",
        { class: "fields-list" },
        ...fieldRows,
        addField,
        h(
          "p",
          { class: "hint" },
          "Read part of the name or the text with a pattern, then use it as a token, like {shop}. The part in ( ) is used.",
        ),
      ),
      h("label", { class: "lbl", for: "edConflict" }, "If the name is taken"),
      conflict,
      h("span"),
      check(
        "edUnzip",
        "Unpack archives into a folder next to them",
        a.unzip,
        (v) => {
          a.unzip = v;
          if (!v) a.trashArchive = false;
          renderThen();
          changed();
        },
        ".zip, .7z, .rar and .tar",
      ),
      a.unzip ? h("span") : null,
      a.unzip
        ? check("edTrashArchive", "Then move the archive to the Trash", a.trashArchive, (v) => {
            a.trashArchive = v;
            changed();
          })
        : null,
    ].filter(Boolean),
  );
  box.replaceChildren(h("h3", null, "Then"), grid);
}

export function refineEl() {
  const inp = h("input", {
    class: "field",
    id: "edRefine",
    placeholder: `Ask ${assistantName()} to change it, e.g. “also catch .gz feeds” or “put them in feeds/{year}”`,
  });
  const btn = h("button", { class: "btn", type: "button" }, svg(ICON.spark), "Change");
  const go = async () => {
    const text = inp.value.trim();
    if (!text) {
      inp.focus();
      return;
    }
    btn.classList.add("busy");
    try {
      const res = await draftRule(text, ED.rule.folder, E.normalizeRule(clone(ED.rule)).rule);
      if (!ED.open) return;
      ED.rule = clone(res.rule);
      ED.notes = res.notes;
      ED.unsure = res.unsure;
      ED.dropped = res.dropped;
      ED.pop = true;
      inp.value = "";
      renderEditor();
      runDry();
    } catch (e) {
      toast(claudeError(e), { err: true });
    } finally {
      btn.classList.remove("busy");
    }
  };
  btn.addEventListener("click", go);
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      go();
    }
  });
  return h(
    "div",
    { class: "dr-sec" },
    h("h3", null, `Change with ${assistantName()}`),
    h("div", { class: "refine" }, inp, btn),
  );
}
