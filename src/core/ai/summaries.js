/* One-line rule summaries, written by the AI for the rules list. */
import * as E from "../../engine/index.js";
import { STOP_CODES } from "./ask-plan.js";
import { quickOpts } from "./options.js";
import { S } from "../state.js";
import { save } from "../store.js";
import { changed } from "../events.js";

/* ——— One-line summaries ———
   Claude writes a short line for each rule, all rules in one quick request. It's written again when
   the rule's checks or destination change, unless the person wrote it. Without Claude, cards show
   the checks cut to two lines. */
export const sumKey = (r) =>
  "s" +
  E.hashStr(
    JSON.stringify([
      r.folder,
      r.scope,
      r.when,
      r.action.op,
      r.action.to,
      r.action.rename,
      !!r.action.classify,
      !!r.action.unzip,
    ]),
  );
const ruleText = (r) =>
  `${E.describeConditions(r, { detail: true })}, ${E.describeAction(r)}.${r.scope === "all" ? " It also sorts files already in the folder." : ""}`;
const Sum = { busy: false, off: false, timer: 0 };
export function scheduleSummaries(ms = 1500) {
  clearTimeout(Sum.timer);
  Sum.timer = setTimeout(refreshSummaries, ms);
}
async function refreshSummaries() {
  if (!S.sample || Sum.busy || Sum.off) return;
  const todo = S.rules.filter((r) => !r.summaryManual && r.when.length && r.summaryKey !== sumKey(r)).slice(0, 15);
  if (!todo.length) return;
  Sum.busy = true;
  try {
    const input = `Write a one-line summary of each file-sorting rule below, for the list of rules in a Mac app. Each at most 60 characters, plain English, sentence case, no full stop. Say what files it catches and where they go, in everyday words, with "→" before the destination folder. Leave out the watched folder, long extension lists and technical details such as XML namespaces or column names; name formats or document types instead. If Claude decides per file, say what it decides.
Examples: "Product feeds (Google, Meta, Yandex, TikTok) → feeds", "Passports, IDs and other personal documents → documents", "PDFs, sorted by Claude into docs subfolders", "Installers older than two weeks → Trash"

Rules:
${todo.map((r, i) => `${i + 1}. “${r.name}”: ${ruleText(r)}`).join("\n")}

Reply with only JSON: {"summaries":[{"rule":1,"text":"the line"}]}`;
    const out = await S.sample.json(input, quickOpts());
    let n = 0;
    for (const x of (out && Array.isArray(out.summaries) && out.summaries) || []) {
      const r = todo[Number(x.rule) - 1];
      const t = typeof x.text === "string" ? x.text.replace(/\s+/g, " ").trim().replace(/\.$/, "").slice(0, 100) : "";
      if (!r || !t || r.summaryManual || !S.rules.includes(r)) continue;
      r.summary = t;
      r.summaryKey = sumKey(r);
      n++;
    }
    if (n) {
      save();
      changed("rules");
    }
  } catch (e) {
    if (STOP_CODES.includes(e && e.code)) Sum.off = true; // not this session; cards keep the checks
  } finally {
    Sum.busy = false;
  }
}
