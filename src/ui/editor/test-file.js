/* Testing any file against the rule: facts built in the page from a dropped or picked File. */
import { assistantName } from "../../core/ai/options.js";
import * as Blobs from "../../io/blobs.js";
import * as E from "../../engine/index.js";
import { failText } from "../../core/routing.js";
import { folderName } from "../../lib/format.js";
import { ICON, extBadge, h, svg } from "../dom.js";
import { edNormalized } from "./editor.js";

// ---- testing any file: facts built in the page from a dropped or picked File
async function fileFacts(file) {
  const B = Blobs,
    name = file.name;
  const entries = /\.(zip|xlsx|xlsm)$/i.test(name) ? await B.zipEntries(file).catch(() => null) : null;
  return E.makeFacts(
    "/test",
    { name, size: file.size, mtimeMs: file.lastModified, birthtimeMs: file.lastModified },
    {
      head: () => B.headOf(name, file, E.HEAD_BYTES, entries),
      archive: async () => (entries ? entries.map((e) => e.name) : []),
      xlsx: () => B.xlsxOf(file, entries),
      source: async () => [],
    },
  );
}
export function testZone() {
  const out = h("div", { id: "edTest" });
  const inp = h("input", { type: "file", id: "edTestFile", class: "vh" });
  const zone = h(
    "label",
    { class: "dropzone", for: "edTestFile" },
    inp,
    h("b", null, "Test any file"),
    h("span", null, "Drop a file here, or click to choose one. Nothing is moved."),
  );
  const run = async (file) => {
    if (!file) return;
    const { rule } = edNormalized();
    out.replaceChildren(h("div", { class: "readout skel" }, h("span"), h("span")));
    try {
      const F = await fileFacts(file);
      const ev = await E.evaluate(rule, F, null);
      let dest = "";
      if (ev.result !== false) {
        if (rule.action.op === "trash") dest = "the Trash";
        else
          try {
            const p = E.plan(rule, F, await E.tokenExtras(rule, F));
            dest = folderName(rule.folder) + "/" + p.dir + "/" + p.fileName;
          } catch (e) {
            dest = e.message;
          }
      }
      const verdict =
        ev.result === true
          ? h("span", { class: "pill match" }, "Fits")
          : ev.result === null
            ? h("span", { class: "pill wait" }, `${assistantName()} would decide`)
            : h("span", { class: "pill no" }, "Doesn't fit");
      const clear = h(
        "button",
        {
          class: "btn ghost icon",
          type: "button",
          "aria-label": "Clear the test",
          onclick: () => out.replaceChildren(),
        },
        svg(ICON.x),
      );
      out.replaceChildren(
        h(
          "div",
          { class: "test-card" },
          h(
            "div",
            { class: "dry-row" },
            extBadge(file.name),
            h(
              "span",
              { class: "nm" },
              h("b", null, file.name),
              h("small", null, ev.result === false ? failText(ev) : "→ " + dest),
            ),
            h("span", { style: "display:flex;gap:6px;align-items:center" }, verdict, clear),
          ),
          traceEl({ ev }),
          E.hasLeaf(rule, "source")
            ? h(
                "p",
                { class: "hint", style: "margin:0 10px 10px" },
                "A dropped file doesn't carry its download address here, so “Downloaded from” always fails in this test.",
              )
            : null,
        ),
      );
    } catch (e) {
      out.replaceChildren(h("div", { class: "notes err" }, h("p", null, "Couldn't read that file: " + e.message)));
    }
  };
  inp.addEventListener("change", () => {
    run(inp.files[0]);
    inp.value = "";
  });
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.classList.add("over");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("over");
    run(e.dataTransfer.files[0]);
  });
  return h("div", { class: "dr-sec" }, h("h3", null, "Test a file"), zone, out);
}
/* Each check for one file: ✓ passed, ✗ failed, ? Claude will answer, – not needed. */
export function traceEl(r) {
  const box = h("div", { class: "why" });
  const keys = [...r.ev.trace.keys()];
  const root = keys[keys.length - 1]; // evaluate() wraps the conditions in one "all" node, recorded last
  const ev = r.ev;
  const walk = (nodes, depth) => {
    for (const n of nodes) {
      const v = ev.trace.has(n) ? ev.trace.get(n) : undefined;
      const cls = v === true ? "y" : v === false ? "n" : v === null ? "u" : "s";
      const mark = v === true ? "✓" : v === false ? "✗" : v === null ? "?" : "–";
      const text = n.items
        ? n.label || (n.type === "any" ? "One of these" : "All of these")
        : (n.label ? n.label + " · " : "") + E.describeLeaf(n).text;
      box.append(
        h(
          "div",
          { class: "ck " + cls, style: `padding-left:${depth * 14}px` },
          h("i", null, mark),
          h(
            "span",
            null,
            text + (v === undefined ? "  (not needed)" : v === null ? `  (${assistantName()} will answer)` : ""),
          ),
        ),
      );
      if (n.items) walk(n.items, depth + 1);
    }
  };
  if (root && root.items) walk(root.items, 0);
  return box;
}
