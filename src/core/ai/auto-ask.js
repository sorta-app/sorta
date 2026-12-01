/* The AI checks new files by itself (Settings), within a daily limit. */
import { assistantName } from "./options.js";
import { askClaude } from "./ask.js";
import { S } from "../state.js";
import { save } from "../store.js";
import { notice } from "../events.js";

/* ——— Claude checks new files by itself (Settings → Claude) ———
   Files that arrive while Sorta watches and need Claude are gathered for a few seconds and checked
   together. Files that were already in the folder still wait for the button. A daily limit keeps a
   burst of downloads from using up the plan; past it, files wait as before. */
const AUTO_GATHER = 12000;
export const auto = { timer: 0, keys: new Set(), pausedUntil: 0, capNoted: "" };
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};
export function autoLeft() {
  if (S.settings.autoDay !== today()) {
    S.settings.autoDay = today();
    S.settings.autoCount = 0;
  }
  return Math.max(0, (Number(S.settings.autoCap) || 100) - (S.settings.autoCount || 0));
}
export function queueAuto(keys) {
  if (!S.settings.autoAsk || !S.sample || !keys.length) return false;
  if (!autoLeft() || auto.pausedUntil > Date.now()) return false;
  for (const k of keys) auto.keys.add(k);
  clearTimeout(auto.timer);
  auto.timer = setTimeout(runAuto, AUTO_GATHER);
  return true;
}
export async function runAuto() {
  auto.timer = 0;
  if (!S.settings.autoAsk || !auto.keys.size) return;
  if (S.ask) {
    auto.timer = setTimeout(runAuto, 5000);
    return;
  } // after the check that's running
  const items = S.waiting.filter((w) => auto.keys.has(w.key));
  auto.keys.clear();
  const left = autoLeft();
  if (!items.length || !left) return;
  const take = items.slice(0, left);
  S.settings.autoCount = (S.settings.autoCount || 0) + take.length;
  save();
  await askClaude(take, { auto: true });
  if (!autoLeft() && auto.capNoted !== today()) {
    auto.capNoted = today();
    notice(
      `${assistantName()} has checked ${S.settings.autoCap} new files today, the daily limit in Settings. New files wait for Ask ${assistantName()} until tomorrow.`,
      { ms: 9000, action: { label: "Settings", view: "settings" } },
    );
  }
}
