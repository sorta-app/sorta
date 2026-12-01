/* Saving and loading Sorta's data: rules, settings and what's waiting in state.json; what it did and
   what arrived in history.json (core/history.js), which is far longer and written only when it changed.
   Also the one-time repairs of older saves. */
import * as E from "../engine/index.js";
import { memSeed } from "./ai/subfolders.js";
import { LIMITS, countFromHistory, historyChanged, takeHistoryChange } from "./history.js";
import { DEFAULT_SETTINGS, S, fileKey } from "./state.js";
import { clone, debounce } from "../lib/util.js";
import { notice, status } from "./events.js";

const list = (x, max) => (Array.isArray(x) ? x.slice(0, max) : []);

/* Reads a JSON file: null if there's none yet. One Sorta can't read is set aside first, so the next
   save never overwrites what's in it. */
async function readJSON(path, what) {
  try {
    return JSON.parse(await S.io.readText(path));
  } catch (e) {
    if (/ENOENT/.test(e.message)) return null;
    const aside = path + ".unreadable-" + new Date().toISOString().replace(/[:.]/g, "-");
    const kept = await S.io.rename(path, aside).then(
      () => true,
      () => false,
    );
    notice(
      `Sorta couldn't read its saved ${what} (${e.message}).` +
        (kept ? " The file is kept as " + S.io.pretty(aside) + "." : ""),
      { error: true, ms: 15000 },
    );
    return null;
  }
}

export const Store = {
  path: () => S.io.dataDir + "/state.json",
  historyPath: () => S.io.dataDir + "/history.json",
  /** Resolves to whether there was a save to load. */
  async load() {
    if (S.mode !== "app") return false;
    const j = await readJSON(Store.path(), "rules");
    const h = await readJSON(Store.historyPath(), "history");
    if (h) {
      S.activity = list(h.activity, LIMITS.activity);
      S.arrivals = list(h.arrivals, LIMITS.arrivals);
      S.sortedToday = h.sortedToday && typeof h.sortedToday === "object" ? h.sortedToday : null;
    } else if (j) {
      // versions before 1.1.1 kept a shorter history in state.json
      S.activity = list(j.activity, LIMITS.activity);
      S.arrivals = list(j.arrivals, LIMITS.arrivals);
      countFromHistory();
      historyChanged();
    }
    if (!j) return false;
    S.rules = (j.rules || []).map((r) => E.normalizeRule(r).rule);
    S.known = j.known && typeof j.known === "object" ? j.known : {};
    S.skip = j.skip && typeof j.skip === "object" ? j.skip : {};
    S.waiting = Array.isArray(j.waiting) ? j.waiting : [];
    S.ai = j.ai && typeof j.ai === "object" ? j.ai : {};
    S.settings = { ...clone(DEFAULT_SETTINGS), ...(j.settings || {}) };
    S.paused = !!j.paused;
    S.subfolders = j.subfolders && typeof j.subfolders === "object" ? j.subfolders : {};
    for (const r of S.rules) memSeed(r); // subfolders older versions kept in the rules themselves
    if (!S.settings.answersRecovered) {
      recoverNoAnswers();
      S.settings.answersRecovered = 1;
    }
    pruneWaiting();
    return true;
  },
  save: debounce(async () => {
    if (S.mode !== "app") return;
    // Claude's answers are kept for the files still waiting, and for the files Claude answered
    // (newest 8,000): a file Claude said no to stays where it is and must not be asked about again
    const aiKeys = new Set(S.waiting.map((w) => w.key));
    const ai = {};
    for (const k in S.ai) if (aiKeys.has(k)) ai[k] = S.ai[k];
    Object.keys(S.ai)
      .filter((k) => !aiKeys.has(k) && S.ai[k] && S.ai[k]._t)
      .sort((x, y) => S.ai[y]._t - S.ai[x]._t)
      .slice(0, 8000)
      .forEach((k) => {
        ai[k] = S.ai[k];
      });
    const payload = {
      v: 1,
      rules: S.rules,
      known: S.known,
      skip: S.skip,
      waiting: S.waiting,
      ai,
      settings: S.settings,
      paused: S.paused,
      subfolders: S.subfolders,
    };
    const history = takeHistoryChange() && {
      v: 1,
      activity: S.activity,
      arrivals: S.arrivals,
      sortedToday: S.sortedToday,
    };
    try {
      // history first: a state.json from before 1.1.1 still holds the history until then
      if (history) await S.io.writeText(Store.historyPath(), JSON.stringify(history));
      await S.io.writeText(Store.path(), JSON.stringify(payload));
    } catch (e) {
      if (history) historyChanged(); // the next save tries again
      status("Couldn't save: " + e.message);
    }
  }, 400),
};
export const save = () => Store.save();

/* Versions before 15 forgot Claude's answer once a file left Waiting, so a file Claude said no to
   came back the next time Sorta looked at existing files. Those answers are still in the arrivals
   log ("Claude said no"); this puts them back, once. */
function recoverNoAnswers() {
  let n = 0;
  for (const a of S.arrivals) {
    const no = (a.reasons || []).find((x) => /^(Claude|AI) said no/.test(x.why || ""));
    if (a.result !== "none" || !no) continue;
    const rule = S.rules.find((r) => r.name === no.rule && r.folder === a.folder);
    if (!rule) continue;
    const key = fileKey(a.folder, { name: a.name, size: a.size });
    const qs = E.aiQuestions(rule);
    if (!qs.length) continue;
    const ans = (S.ai[key] = S.ai[key] || {});
    for (const q of qs) if (!(E.aiKey(q) in ans)) ans[E.aiKey(q)] = false;
    ans._t = ans._t || a.t || Date.now();
    const before = S.waiting.length;
    S.waiting = S.waiting.filter((w) => !(w.key === key && w.ruleId === rule.id));
    n += before - S.waiting.length;
  }
  S.recovered = n;
}
/* Files wait only for rules that are on. */
export function pruneWaiting() {
  const before = S.waiting.length;
  S.waiting = S.waiting.filter((w) => S.rules.some((r) => r.id === w.ruleId && r.on));
  return before - S.waiting.length;
}

// where this copy keeps its data, as people read it: ~/.sorta (artifact) or ~/Library/Application Support/Sorta (Mac app)
export const dataName = () => (S.io && S.io.dataDir ? S.io.pretty(S.io.dataDir) : "~/.sorta");
