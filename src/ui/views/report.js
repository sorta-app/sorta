/* The Folder report view. */
import * as E from "../../engine/index.js";
import { watchedFolders } from "../../core/folders.js";
import { buildReport } from "../../core/report.js";
import { S } from "../../core/state.js";
import { fmtAgo, fmtSize, folderName, plural } from "../../lib/format.js";
import { clone } from "../../lib/util.js";
import { $, ICON, extBadge, h, svg } from "../dom.js";
import { openEditor } from "../editor/editor.js";
import { setView } from "../shell.js";
import { toast } from "../toast.js";

const REP = { folder: "", data: null, token: 0 };
const KIND_NAMES = {
  image: "Images",
  video: "Videos",
  audio: "Audio",
  document: "Documents",
  spreadsheet: "Spreadsheets",
  presentation: "Presentations",
  archive: "Archives",
  installer: "Installers",
  code: "Code",
  font: "Fonts",
  design: "Design files",
  other: "Other",
};

export async function renderReport() {
  const box = $("#reportBox");
  const folders = watchedFolders();
  if (!folders.includes(REP.folder)) {
    REP.folder = folders[0] || "";
    REP.data = null;
  }
  const pick = h(
    "select",
    { class: "field", id: "repFolder", "aria-label": "Folder" },
    ...folders.map((f) => h("option", { value: f, selected: f === REP.folder }, `${folderName(f)} · ${f}`)),
  );
  pick.addEventListener("change", () => {
    REP.folder = pick.value;
    REP.data = null;
    renderReport();
  });
  const again = h(
    "button",
    {
      class: "btn small",
      type: "button",
      onclick: () => {
        REP.data = null;
        renderReport();
      },
    },
    "Look again",
  );
  const head = h("div", { class: "rep-head" }, pick, again);
  if (!REP.folder) {
    box.replaceChildren(h("div", { class: "rep-card" }, h("p", null, "Watch a folder first.")));
    return;
  }
  if (!REP.data || REP.data.folder !== REP.folder) {
    const prog = h("span", null, `Looking at the files in ${folderName(REP.folder)}…`);
    again.disabled = true;
    box.replaceChildren(head, h("div", { class: "rep-card rep-loading" }, h("i", { class: "rep-pulse" }), prog));
    const token = ++REP.token,
      folder = REP.folder;
    const data = await buildReport(folder, (msg) => {
      if (token === REP.token) prog.textContent = msg;
    }).catch((e) => ({ folder, error: e.message }));
    if (token !== REP.token) return;
    REP.data = data;
    if (S.view !== "report") return;
    again.disabled = false;
  }
  box.replaceChildren(head, ...reportCards(REP.data));
}
function reportCards(d) {
  if (d.error)
    return [
      h("div", { class: "rep-card" }, h("p", null, `Sorta couldn't look at ${folderName(d.folder)}: ${d.error}`)),
    ];
  const stat = (big, small) => h("div", { class: "ap-stat" }, h("b", null, big), h("small", null, small));
  const extraN = d.copies.reduce((n, c) => n + c.extra.length, 0),
    extraB = d.copies.reduce((n, c) => n + c.size * c.extra.length, 0);
  const bars = (rows, label) => {
    const max = Math.max(1, ...rows.map((r) => r.bytes));
    return h(
      "ul",
      { class: "rep-bars" },
      ...rows.map((r, i) =>
        h(
          "li",
          { style: `--i:${i}` },
          h("span", { class: "rb-name" }, label(r)),
          h(
            "span",
            { class: "rb-track" },
            h("i", { style: `--w:${Math.max(1.5, (r.bytes / max) * 100).toFixed(1)}%` }),
          ),
          h("span", { class: "rb-num" }, `${r.n.toLocaleString()} · ${fmtSize(r.bytes)}`),
        ),
      ),
    );
  };
  const reveal = (name) =>
    h(
      "button",
      {
        class: "btn small ghost icon",
        type: "button",
        title: "Show in Finder",
        "aria-label": "Show " + name + " in Finder",
        onclick: () =>
          S.io.reveal(E.joinPath(S.io.expand(d.folder), name)).catch((e) => toast(e.message, { err: true })),
      },
      svg(ICON.eye),
    );
  const presetBtn = (key, label) =>
    h(
      "button",
      {
        class: "btn small",
        type: "button",
        onclick: () => {
          const p = E.PRESETS.find((x) => x.key === key);
          setView("rules");
          openEditor(E.normalizeRule({ ...clone(p.rule), folder: d.folder }).rule, { isNew: true });
        },
      },
      label,
    );
  const cards = [
    h(
      "div",
      { class: "rep-card" },
      h(
        "div",
        { class: "ap-stats" },
        stat(d.files.toLocaleString(), d.files === 1 ? "file at the top" : "files at the top"),
        stat(fmtSize(d.total), "in all"),
        stat(extraN.toLocaleString(), extraN === 1 ? "exact copy" : "exact copies"),
        stat(fmtSize(extraB), "the copies take"),
      ),
      h(
        "p",
        { class: "sub-note" },
        `Only the top level of ${folderName(d.folder)} counts; its ${plural(d.folders, "folder")} ${d.folders === 1 ? "isn't" : "aren't"} opened. Looked ${fmtAgo(d.t)}.`,
      ),
    ),
    h(
      "div",
      { class: "rep-card" },
      h("h2", null, "What kind"),
      bars(d.kinds, (r) => KIND_NAMES[r.kind] || r.kind),
    ),
    h(
      "div",
      { class: "rep-card" },
      h("h2", null, "How long they've been here"),
      bars(
        d.ages.filter((a) => a.n),
        (r) => r.label,
      ),
    ),
  ];
  // exact copies
  const shown = d.copies.slice(0, 12);
  cards.push(
    h(
      "div",
      { class: "rep-card" },
      h(
        "div",
        { class: "rep-title" },
        h("h2", null, "Exact copies"),
        extraN ? presetBtn("copies", "Make a rule that trashes them") : null,
      ),
      extraN
        ? h(
            "p",
            null,
            `${plural(extraN, "file")} ${extraN === 1 ? "is a byte-for-byte copy" : "are byte-for-byte copies"} of another file here. The rule keeps the one that arrived first and moves the others to the Trash, after a dry run.`,
          )
        : h("p", null, d.cut ? "None among the files Sorta compared." : "None. Every file here is different."),
      shown.length
        ? h(
            "ul",
            { class: "rep-list" },
            ...shown.map((c) =>
              h(
                "li",
                null,
                extBadge(c.keep.name),
                h(
                  "span",
                  { class: "rl-name" },
                  h("b", { title: c.keep.name }, c.keep.name),
                  h(
                    "small",
                    { title: c.extra.map((x) => x.name).join("\n") },
                    `${plural(c.extra.length, "copy", "copies")}: ${c.extra
                      .map((x) => x.name)
                      .slice(0, 3)
                      .join(", ")}${c.extra.length > 3 ? "…" : ""}`,
                  ),
                ),
                h("b", { class: "rl-size" }, fmtSize(c.size * c.extra.length)),
                reveal(c.extra[0].name),
              ),
            ),
          )
        : null,
      d.copies.length > shown.length
        ? h("p", { class: "sub-note" }, `And ${plural(d.copies.length - shown.length, "more file")} with copies.`)
        : null,
      d.cut
        ? h(
            "p",
            { class: "sub-note" },
            `${d.unread.toLocaleString()} files weren't compared, to keep the reading under 3 GB. The rule checks them as it goes.`,
          )
        : null,
      h("p", { class: "sub-note" }, "Files over 256 MB are never compared."),
    ),
  );
  // old installers
  if (d.oldInstallers.length) {
    const b = d.oldInstallers.reduce((n, f) => n + f.size, 0);
    cards.push(
      h(
        "div",
        { class: "rep-card" },
        h(
          "div",
          { class: "rep-title" },
          h("h2", null, "Old installers"),
          presetBtn("old-installers", "Make a rule that trashes them"),
        ),
        h(
          "p",
          null,
          `${plural(d.oldInstallers.length, "installer")} (.dmg, .pkg and the like) arrived more than two weeks ago and take ${fmtSize(b)}. Once an app is installed, its installer is rarely needed again.`,
        ),
      ),
    );
  }
  cards.push(
    h(
      "div",
      { class: "rep-card" },
      h("h2", null, "Biggest files"),
      h(
        "ul",
        { class: "rep-list" },
        ...d.biggest.map((f) =>
          h(
            "li",
            null,
            extBadge(f.name),
            h(
              "span",
              { class: "rl-name" },
              h("b", { title: f.name }, f.name),
              h("small", null, "arrived " + fmtAgo(f.born)),
            ),
            h("b", { class: "rl-size" }, fmtSize(f.size)),
            reveal(f.name),
          ),
        ),
      ),
    ),
  );
  return cards;
}
