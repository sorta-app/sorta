/* The editor's conditions: one row per check, groups, adding and removing. */
import { assistantName } from "../../core/ai/options.js";
import * as E from "../../engine/index.js";
import { $, ICON, h, svg } from "../dom.js";
import { DEFAULT_LEAF, ED, changed, typeOptions } from "./editor.js";
import { costClass } from "../sentence.js";

function listInput(arr, placeholder, onSet, mono = true) {
  const inp = h("input", { class: "field" + (mono ? " mono" : ""), value: arr.join(", "), placeholder });
  inp.addEventListener("input", () => {
    onSet(
      inp.value
        .split(/\s*,\s*/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
    changed();
  });
  return inp;
}
function textInput(val, placeholder, onSet, mono = false) {
  const inp = h("input", { class: "field" + (mono ? " mono" : ""), value: val || "", placeholder });
  inp.addEventListener("input", () => {
    onSet(inp.value);
    changed();
  });
  return inp;
}
function selectInput(val, opts, onSet, cls = "narrow") {
  const s = h(
    "select",
    { class: "field " + cls },
    ...opts.map(([v, t]) => h("option", { value: v, selected: v === val }, t)),
  );
  s.addEventListener("change", () => {
    onSet(s.value);
    changed();
  });
  return s;
}

function leafFields(n) {
  switch (n.type) {
    case "ext":
      return [
        listInput(n.values || [], "xml, csv, tsv", (v) => {
          n.values = v.map((x) => x.replace(/^\*?\.+/, "").toLowerCase());
        }),
      ];
    case "kind": {
      const wrap = h("div", { class: "kinds" });
      for (const k of Object.keys(E.KINDS)) {
        const cb = h("input", { type: "checkbox", checked: (n.values || []).includes(k) });
        cb.addEventListener("change", () => {
          n.values = Object.keys(E.KINDS).filter((x) => (x === k ? cb.checked : (n.values || []).includes(x)));
          changed();
        });
        wrap.append(h("label", { title: E.KINDS[k].join(", ") }, cb, k));
      }
      return [wrap];
    }
    case "name":
      return [
        selectInput(
          n.op || "contains",
          [
            ["contains", "contains"],
            ["starts", "starts with"],
            ["ends", "ends with"],
            ["glob", "matches (* ?)"],
            ["regex", "matches pattern"],
          ],
          (v) => {
            n.op = v;
          },
        ),
        textInput(
          n.value,
          n.op === "regex" ? "^IMG_\\d+" : "Screenshot",
          (v) => {
            n.value = v;
          },
          n.op === "regex" || n.op === "glob",
        ),
      ];
    case "size": {
      const num = h("input", {
        class: "field narrow mono",
        type: "number",
        min: "0",
        step: "any",
        value: n.mb ?? "",
        style: "width:96px",
        "aria-label": "Megabytes",
      });
      num.addEventListener("input", () => {
        n.mb = Number(num.value);
        changed();
      });
      return [
        selectInput(
          n.op || "gt",
          [
            ["gt", "larger than"],
            ["lt", "smaller than"],
          ],
          (v) => {
            n.op = v;
          },
        ),
        num,
        h("span", { class: "narrow", style: "align-self:center;color:var(--ink-3)" }, "MB"),
      ];
    }
    case "age": {
      const num = h("input", {
        class: "field narrow mono",
        type: "number",
        min: "0",
        step: "any",
        value: n.days ?? "",
        style: "width:96px",
        "aria-label": "Days",
      });
      num.addEventListener("input", () => {
        n.days = Number(num.value);
        changed();
      });
      return [
        selectInput(
          n.op || "gt",
          [
            ["gt", "older than"],
            ["lt", "newer than"],
          ],
          (v) => {
            n.op = v;
          },
        ),
        num,
        h("span", { class: "narrow", style: "align-self:center;color:var(--ink-3)" }, "days"),
        h(
          "p",
          { class: "hint" },
          "Counts from when the file landed in the folder. Pair it with “New and existing files”, since a new file is never old.",
        ),
      ];
    }
    case "source":
      return [
        listInput(n.values || [], "merchants.google.com, envato.com", (v) => {
          n.values = v.map((x) => x.toLowerCase());
        }),
        h(
          "p",
          { class: "hint" },
          "Matches part of the web address a file was downloaded from, its page or the site that linked to it (mail.google.com catches Gmail attachments). Sorta reads it from the file or from the download lists of Chrome, Edge, Brave, Arc, Yandex, Opera, Vivaldi and Safari, only on this Mac. Files you made yourself, or got from Telegram, Slack and the like, have none.",
        ),
      ];
    case "text":
      return [
        selectInput(
          n.op || "contains",
          [
            ["contains", "contains"],
            ["regex", "matches pattern"],
          ],
          (v) => {
            n.op = v;
          },
        ),
        listInput(n.values || [], "<yml_catalog, <offers>", (v) => {
          n.values = v;
        }),
        h("p", { class: "hint" }, "Looks at the first 256 KB. Separate alternatives with commas."),
      ];
    case "xml":
      return [
        listInput(n.root || [], "Root element, e.g. yml_catalog", (v) => {
          n.root = v;
        }),
        listInput(n.ns || [], "Namespace, e.g. http://base.google.com/ns/1.0", (v) => {
          n.ns = v;
        }),
        h(
          "p",
          { class: "hint" },
          "Matches when the root is one of these and one of the namespaces is declared. Leave one empty to skip it.",
        ),
      ];
    case "columns": {
      const min = h("input", {
        class: "field narrow mono",
        type: "number",
        min: "0",
        value: n.min || "",
        placeholder: "all",
        style: "width:80px",
        "aria-label": "At least how many columns",
      });
      min.addEventListener("input", () => {
        n.min = Number(min.value) || 0;
        changed();
      });
      return [
        listInput(n.columns || [], "id, title, price, link", (v) => {
          n.columns = v.map((x) => x.toLowerCase());
        }),
        h("span", { class: "narrow", style: "align-self:center;color:var(--ink-3);font-size:12px" }, "at least"),
        min,
        h("p", { class: "hint" }, "Reads the first line of a CSV or TSV. Leave the number empty to need every column."),
      ];
    }
    case "archive":
      return [
        listInput(n.ext || [], "Has a file ending in: aep, aepx", (v) => {
          n.ext = v.map((x) => x.replace(/^\*?\.+/, "").toLowerCase());
        }),
        textInput(n.name, "…or a path containing", (v) => {
          n.name = v;
        }),
        h("p", { class: "hint" }, "Lists what's inside .zip, .7z, .rar and .tar archives without unpacking them."),
      ];
    case "dupe":
      return [
        h(
          "p",
          { class: "hint", style: "margin:0" },
          "The folder already has a file with exactly the same contents that arrived earlier, like report (1).pdf next to report.pdf. Sorta compares sizes first, then the bytes (SHA-256), so different files with the same name never count. The earlier file is never touched. Files over 256 MB are never called copies.",
        ),
      ];
    case "ai": {
      const ta = h(
        "textarea",
        { class: "field", rows: 2, placeholder: "Is this an invoice or a receipt?" },
        n.question || "",
      );
      ta.value = n.question || "";
      ta.addEventListener("input", () => {
        n.question = ta.value;
        changed();
      });
      return [
        ta,
        h(
          "p",
          { class: "hint" },
          `Files that pass the other checks wait in “Waiting for ${assistantName()}” until ${assistantName()} checks them: when you press Ask ${assistantName()}, or by itself for new files if that's on in Settings → ${assistantName()}.`,
        ),
      ];
    }
  }
  return [];
}

function leafEl(n, arr, idx, depth) {
  const type = h(
    "select",
    { class: "field", "aria-label": "Condition type" },
    ...typeOptions().map(([g, opts]) =>
      h("optgroup", { label: g }, ...opts.map(([v, t]) => h("option", { value: v, selected: v === n.type }, t))),
    ),
  );
  type.addEventListener("change", () => {
    const label = n.label;
    arr[idx] = DEFAULT_LEAF[type.value]();
    if (label) arr[idx].label = label;
    changed(true);
  });
  const not = h(
    "button",
    { class: "not-btn", type: "button", "aria-pressed": String(!!n.not), title: "Flip this condition" },
    n.not ? "is not" : "is",
  );
  not.addEventListener("click", () => {
    n.not = !n.not;
    if (!n.not) delete n.not;
    not.setAttribute("aria-pressed", String(!!n.not));
    not.textContent = n.not ? "is not" : "is";
    changed();
  });
  const rm = h(
    "button",
    {
      class: "btn ghost icon",
      type: "button",
      "aria-label": "Remove condition",
      onclick: () => {
        arr.splice(idx, 1);
        changed(true);
      },
    },
    svg(ICON.x),
  );
  const fields = h("div", { class: "fields" }, ...leafFields(n));
  if (depth > 0)
    fields.append(
      textInput(n.label, "Label (optional), e.g. Yandex Market YML", (v) => {
        n.label = v;
        if (!v) delete n.label;
      }),
    );
  return h("div", { class: "cond " + costClass(n) }, type, fields, h("div", { class: "side" }, not, rm));
}

function groupEl(n, arr, idx, depth) {
  const mode = h(
    "select",
    { class: "field", "aria-label": "Group type" },
    h("option", { value: "any", selected: n.type === "any" }, "One of these is true"),
    h("option", { value: "all", selected: n.type === "all" }, "All of these are true"),
  );
  mode.addEventListener("change", () => {
    n.type = mode.value;
    changed();
  });
  const label = textInput(n.label, "Label, e.g. Known feed format", (v) => {
    n.label = v;
    if (!v) delete n.label;
  });
  const rm = h(
    "button",
    {
      class: "btn ghost icon",
      type: "button",
      "aria-label": "Remove group",
      onclick: () => {
        arr.splice(idx, 1);
        changed(true);
      },
    },
    svg(ICON.x),
  );
  const list = h("div", { class: "cond-list" }, ...n.items.map((c, i) => nodeEl(c, n.items, i, depth + 1)));
  const adds = h(
    "div",
    { class: "add-row" },
    h(
      "button",
      {
        class: "btn small",
        type: "button",
        onclick: () => {
          n.items.push(DEFAULT_LEAF.ext());
          changed(true);
        },
      },
      "+ Condition",
    ),
    depth < 1
      ? h(
          "button",
          {
            class: "btn small ghost",
            type: "button",
            onclick: () => {
              n.items.push({ type: "all", items: [DEFAULT_LEAF.ext()] });
              changed(true);
            },
          },
          "+ All-of group",
        )
      : null,
  );
  return h("div", { class: "group" }, h("div", { class: "group-head" }, mode, label, rm), list, adds);
}
function nodeEl(n, arr, idx, depth) {
  return n.items ? groupEl(n, arr, idx, depth) : leafEl(n, arr, idx, depth);
}

export function renderConds() {
  const box = $("#edConds");
  if (!box) return;
  const r = ED.rule;
  box.replaceChildren(
    ...r.when.map((n, i) => nodeEl(n, r.when, i, 0)),
    h(
      "div",
      { class: "add-row" },
      h(
        "button",
        {
          class: "btn small",
          type: "button",
          onclick: () => {
            r.when.push(DEFAULT_LEAF.ext());
            changed(true);
          },
        },
        "+ Condition",
      ),
      h(
        "button",
        {
          class: "btn small ghost",
          type: "button",
          onclick: () => {
            r.when.push({ type: "any", items: [DEFAULT_LEAF.xml(), DEFAULT_LEAF.columns()] });
            changed(true);
          },
        },
        "+ “One of” group",
      ),
    ),
  );
}
