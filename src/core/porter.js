/* Exporting and importing rules as JSON. */
import * as E from "../engine/index.js";
import { stripRule } from "./ai/draft.js";
import { scheduleSummaries } from "./ai/summaries.js";
import { S } from "./state.js";

// ------------------------------------------------------------------ export / import rules
export function exportJson() {
  return JSON.stringify(
    {
      app: "Sorta",
      version: 1,
      exported: new Date().toISOString(),
      rules: S.rules.map((r) => ({ ...stripRule(r), on: r.on })),
    },
    null,
    2,
  );
}
export function importRules(text) {
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error("That isn't valid JSON. Paste the whole export, starting with {.");
  }
  const list = Array.isArray(j) ? j : Array.isArray(j && j.rules) ? j.rules : [j];
  const added = [];
  const bad = [];
  for (const raw of list) {
    const { rule, error } = E.normalizeRule({ ...raw, id: undefined, on: false, sorted: 0, source: "import" });
    if (error) {
      bad.push((raw && raw.name) || "a rule");
      continue;
    }
    S.rules.push(rule);
    added.push(rule);
    if (!S.settings.watched.includes(rule.folder)) S.settings.watched.push(rule.folder);
  }
  if (added.length) scheduleSummaries();
  return { added, bad };
}
