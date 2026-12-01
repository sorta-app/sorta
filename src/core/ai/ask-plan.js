/* Planning a run of questions about waiting files: batches, and estimates of tokens and time. */
import * as E from "../../engine/index.js";
import { assistantName, claudeOpts } from "./options.js";
import { subfoldersFor } from "./subfolders.js";
import { MODELS, S } from "../state.js";
import { uniq } from "../../lib/util.js";

/* ——— Asking Claude about waiting files ———
   One request at a time: files with a picture (an image, or a PDF's first page) go a few to a
   request, other files up to six. Each file is sorted as soon as its answer arrives.
   Claude doesn't report how many tokens a call used, so the counts shown are Sorta's estimates. */
export const IMG_TOKENS = 1600; // each picture is downsized to about 1.2 megapixels before it's sent
export const PER_REQUEST = 6;
export const picsPerRequest = () => Math.max(1, Math.min(4, S.maxImages || 4));
export const tokOf = (s) => Math.ceil(String(s || "").length / 3); // rough, for Latin and Cyrillic text alike
export const STOP_CODES = [
  "not_granted",
  "sampling_disabled",
  "rate_limited",
  "session_expired",
  "not_declared",
  "capability_disabled",
  "capability_removed",
  // the Mac app's providers: no key yet, a refused key, Claude Code missing or signed out
  "no_provider",
  "auth",
  "no_claude_code",
  "not_logged_in",
];
function willHavePicture(w) {
  if (!S.images || S.mode !== "app") return false;
  const x = E.extOf(w.name).toLowerCase();
  if (["png", "jpg", "jpeg", "gif", "webp"].includes(x)) return w.size < 5 * 1048576;
  return ["pdf", "heic", "heif", "tif", "tiff"].includes(x) && w.size < 60 * 1048576;
}
function fileTokens(w, pic) {
  const meta = 45 + tokOf(w.name);
  if (pic) return meta + IMG_TOKENS;
  if (E.isArchiveName(w.name)) return meta + 320;
  if (
    ["image", "video", "audio", "installer", "font"].includes(E.kindOf(w.name)) ||
    E.extOf(w.name).toLowerCase() === "pdf" ||
    !w.size
  )
    return meta;
  return meta + 80 + Math.ceil(Math.min(w.size, 1500) / 2.7);
}
export function readProfile() {
  const o = claudeOpts("read");
  const tier = o.modelTier === "inherit" ? "default" : o.modelTier;
  const think = o.effort
    ? { low: 300, medium: 900, high: 2500 }[o.effort]
    : { quick: 200, default: 900, complex: 1500 }[tier] || 900;
  const m = MODELS.find((x) => x.id === S.settings.claudeRead) || MODELS[2];
  return {
    think,
    secs: { quick: 4, default: 12, complex: 22 }[tier] || 12,
    model: m.tier === "inherit" ? `the one your ${assistantName()} chat uses` : m.label.split(" · ")[0],
  };
}
export const catListText = (list) => list.map((x) => `- ${x.name}${x.hint ? ": " + x.hint : ""}`).join("\n");
export function planAsk(items) {
  const jobs = items.map((w) => {
    const own = S.rules.find((r) => r.id === w.ruleId);
    const mine = S.rules.filter((r) => r.on && r.folder === w.folder);
    const upTo = own && mine.includes(own) ? mine.slice(0, mine.indexOf(own) + 1) : mine;
    return {
      w,
      qs: uniq(upTo.flatMap(E.aiQuestions)),
      cats: own && own.action.classify ? [own] : [],
      titles: own && E.needsTitle(own) ? [own] : [],
      pic: willHavePicture(w),
    };
  });
  const batches = [],
    pics = jobs.filter((j) => j.pic),
    PICS = picsPerRequest();
  for (let i = 0; i < pics.length; i += PICS) batches.push(pics.slice(i, i + PICS));
  const rest = jobs.filter((j) => !j.pic);
  for (let i = 0; i < rest.length; i += PER_REQUEST) batches.push(rest.slice(i, i + PER_REQUEST));
  const P = readProfile();
  let requests = 0,
    inTok = 0,
    outTok = 0;
  for (const b of batches) {
    const qs = uniq(b.flatMap((j) => j.qs)),
      cats = uniq(b.flatMap((j) => j.cats)),
      names = b.filter((j) => j.titles.length).length;
    if (!qs.length && !cats.length && !names) continue;
    requests++;
    inTok +=
      170 +
      qs.reduce((n, q) => n + tokOf(q) + 4, 0) +
      cats.reduce((n, r) => n + 90 + tokOf(catListText(subfoldersFor(r))), 0) +
      (names ? 90 : 0) +
      b.reduce((n, j) => n + fileTokens(j.w, j.pic), 0);
    outTok += P.think + 25 + b.length * (qs.length + cats.length) * 30 + names * 30;
  }
  return {
    jobs,
    batches,
    requests,
    inTok,
    outTok,
    pics: jobs.length - rest.length,
    texts: rest.length,
    secs: requests * P.secs,
    model: P.model,
  };
}
