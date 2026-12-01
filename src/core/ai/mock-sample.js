/* Canned answers for a copy of the page opened outside Claude (local testing). */
import { assistantName } from "./options.js";
import * as E from "../../engine/index.js";
import { clone, sleep } from "../../lib/util.js";

/* Canned answers for a copy of the page opened outside Claude (local testing). */
export function mockSample() {
  const fn = async () => ({ text: "" });
  fn.limits = async () => ({});
  fn.json = async (input) => {
    await sleep(900);
    const s = String(input);
    if (s.startsWith("Write a one-line summary")) {
      const rows = [
        ...s.matchAll(/^(\d+)\. “([^”]+)”: [\s\S]*?(?:move|copy) it to ([^,.\n]+)|^(\d+)\. “([^”]+)”: [^\n]*Trash/gm),
      ];
      return {
        summaries: rows.map((m) =>
          m[1]
            ? { rule: Number(m[1]), text: `${m[2]} → ${m[3].replace(/\/?\{category\}.*$/, "")} (demo)` }
            : { rule: Number(m[4]), text: `${m[5]} → Trash (demo)` },
        ),
      };
    }
    if (s.startsWith("A person picked"))
      return {
        prompt: "In Downloads, when a .zip arrives that has an .aep or .aepx file inside, move it to ./ae_templates",
        why: "The picked archives each contain an After Effects project; the other zip has only photos.",
      };
    if (s.startsWith("You help a file-sorting")) {
      const qn = (s.match(/^Q\d+ \(/gm) || []).length;
      const names = [...s.matchAll(/^FILE (\d+).*\nname: (.+)$/gm)].map((m) => ({ file: Number(m[1]), name: m[2] }));
      const answers = names.flatMap(({ file, name }) =>
        Array.from({ length: qn }, (_, i) => {
          const yes = /invoice|receipt|bill|сч[её]т|чек/i.test(name);
          return {
            file,
            q: i + 1,
            yes,
            why: yes ? "the name says it's an invoice (demo answer)" : "nothing suggests an invoice (demo answer)",
          };
        }),
      );
      // subfolder tasks: pick the listed subfolder whose name shares a word with the file name
      const categories = [];
      for (const m of s.matchAll(
        /^Task T(\d+): put (?:each of files|file) ([\d, ]+) into[^\n]*\n([\s\S]*?)(?=\n\n)/gm,
      )) {
        const list = [...m[3].matchAll(/^- ([^:\n]+)/gm)].map((x) => x[1].trim());
        const other = (/answer "([^"]+)"/.exec(m[3]) || [])[1] || "other";
        for (const file of m[2].split(",").map(Number)) {
          const nm = ((names.find((x) => x.file === file) || {}).name || "").toLowerCase();
          const hit = list.find((c) =>
            c
              .toLowerCase()
              .split(/\s+/)
              .some((w) => w.length > 3 && nm.includes(w.replace(/s$/, ""))),
          );
          // asked to name one: the first word of the file name, as a demo stand-in
          const invent =
            /name a new subfolder|Name the subfolder yourself/.test(m[3]) && (/[a-zа-яё]{3,}/i.exec(nm) || [])[0];
          if (hit || !invent)
            categories.push({
              file,
              task: Number(m[1]),
              category: hit || other,
              why: hit ? "the name fits (demo answer)" : "nothing fits (demo answer)",
            });
          else
            categories.push({
              file,
              task: Number(m[1]),
              category: invent,
              why: "named after the file (demo answer)",
              about: `files like ${nm} (demo answer)`,
            });
        }
      }
      // names: the old name tidied up, as a demo stand-in
      const toName = ((/^Names: give (?:files? )([\d, ]+) a clear/m.exec(s) || [])[1] || "")
        .split(",")
        .map(Number)
        .filter(Boolean);
      const named = toName.map((file) => {
        const nm = (names.find((x) => x.file === file) || {}).name || "";
        return {
          file,
          name:
            "2026-12 " +
            nm
              .replace(/\.[^.]+$/, "")
              .replace(/[_-]+/g, " ")
              .replace(/\b\w/g, (c) => c.toUpperCase()) +
            " (demo)",
        };
      });
      return { answers, categories, names: named };
    }
    const req = s.split('The person wrote:\n"""\n')[1] || s;
    const pick = /aep|after effects|\.zip/i.test(req)
      ? "ae"
      : /feed|фид/i.test(req)
        ? "feeds"
        : /screenshot|скрин/i.test(req)
          ? "shots"
          : "images";
    return {
      rule: clone(E.PRESETS.find((p) => p.key === pick).rule),
      notes: `This is a canned demo answer because ${assistantName()} isn't connected in this copy of the page.`,
      unsure: "",
    };
  };
  return fn;
}
