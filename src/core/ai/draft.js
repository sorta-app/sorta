/* Drafting rules from the person's words, and suggesting a request from picked files. */
import * as E from "../../engine/index.js";
import { digest } from "./digest.js";
import { claudeOpts } from "./options.js";
import { COMPILE_GUIDE } from "./prompts.js";
import { memLabel, memShown } from "./subfolders.js";
import { sumKey } from "./summaries.js";
import { factsFor } from "../facts.js";
import { isCandidate, watchedFolders } from "../folders.js";
import { S } from "../state.js";

async function folderNames(folder, max = 80) {
  try {
    const entries = (await S.io.list(folder)).filter(isCandidate);
    const withTime = await Promise.all(
      entries.slice(0, 300).map(async (e) => {
        try {
          return { name: e.name, t: (await S.io.stat(E.joinPath(S.io.expand(folder), e.name))).mtimeMs };
        } catch {
          return { name: e.name, t: 0 };
        }
      }),
    );
    return withTime
      .sort((a, b) => b.t - a.t)
      .slice(0, max)
      .map((x) => x.name);
  } catch {
    return [];
  }
}

export async function draftRule(text, folder, base) {
  const names = await folderNames(folder);
  const input =
    COMPILE_GUIDE.replace("DEFAULT_FOLDER", folder) +
    `\n\nFolders the person already watches: ${watchedFolders().join(", ")}` +
    `\nFiles at the top of ${folder} right now (newest first): ${names.length ? names.join(" | ") : "(none)"}` +
    memoryForDraft() +
    (base
      ? `\n\nThe current rule is:\n${JSON.stringify(stripRule(base))}\nChange it as the person asks below and return the whole new rule.`
      : "") +
    `\n\nThe person wrote:\n"""\n${text}\n"""`;
  const out = await S.sample.json(input, claudeOpts("draft"));
  const raw = (out && out.rule) || out || {};
  const res = E.normalizeRule(
    {
      ...raw,
      id: base ? base.id : undefined,
      on: base ? base.on : false,
      sorted: base ? base.sorted : 0,
      folder: raw.folder || folder,
      source: "claude",
      prompt: base ? base.prompt : text,
    },
    { folder },
  );
  // Claude's draft comes with a summary; one the person wrote stays
  delete res.rule.summaryManual;
  if (base && base.summaryManual && base.summary) {
    res.rule.summary = base.summary;
    res.rule.summaryManual = true;
  } else if (res.rule.summary) res.rule.summaryKey = sumKey(res.rule);
  return { ...res, notes: String(out?.notes || "").slice(0, 600), unsure: String(out?.unsure || "").slice(0, 300) };
}
function memoryForDraft() {
  const keys = Object.keys(S.subfolders).filter((k) => memShown(k).length);
  if (!keys.length) return "";
  return (
    '\n\nSubfolders Sorta has already made, by destination. A rule whose "to" puts {category} in the same place (e.g. docs/{category}) gets these automatically, so don\'t repeat them in classify.categories; list only new ones the person names:\n' +
    keys
      .map(
        (k) =>
          `- in ${memLabel(k)}: ${memShown(k)
            .map((x) => x.name + (x.hint ? ` (${x.hint})` : ""))
            .join("; ")}`,
      )
      .join("\n")
  );
}
export function stripRule(r) {
  return { name: r.name, folder: r.folder, scope: r.scope, when: r.when, action: r.action };
}

export async function suggestPrompt(folder, picked, others, dest) {
  const pickedFacts = picked.slice(0, 10).map((f) => factsFor(folder, f));
  const exts = new Set(pickedFacts.map((F) => F.ext));
  const contrast = others
    .filter((f) => exts.has(E.extOf(f.name)))
    .slice(0, 8)
    .map((f) => factsFor(folder, f));
  const otherNames = others.slice(0, 60).map((f) => f.name);
  const dig = async (arr) =>
    (await Promise.all(arr.map((F) => digest(F, 600)))).map((d, i) => `#${i + 1}\n${d}`).join("\n\n");
  const input = `A person picked some files in ${folder} and wants a sorting rule that catches files like these and not the others. Write the request they could type into the app: one or two plain sentences in their voice that name the folder, the exact signals to look for (extension, name pattern, format signatures such as XML root or namespace or CSV columns, or what's inside an archive) and the destination subfolder. Prefer exact signals. Only suggest asking Claude to read the file when nothing exact separates them.

Destination they want: ${dest ? dest : "(not given; suggest a short lowercase subfolder name)"}

PICKED FILES
${await dig(pickedFacts)}

OTHER FILES WITH THE SAME EXTENSIONS (should not match unless clearly the same kind)
${contrast.length ? await dig(contrast) : "(none)"}

OTHER NAMES IN THE FOLDER
${otherNames.join(" | ") || "(none)"}

Reply with only JSON: {"prompt":"the request","why":"one sentence: what the picked files share that the others don't"}`;
  return S.sample.json(input, claudeOpts("draft"));
}
