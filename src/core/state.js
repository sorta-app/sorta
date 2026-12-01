/* The app's state: rules, history, answers, settings. One object, owned by the core. */
import { clone } from "../lib/util.js";

// ------------------------------------------------------------------ state
export const DEFAULT_SETTINGS = {
  interval: 3,
  notify: true,
  groqModel: "whisper-large-v3-turbo",
  groqLang: "",
  micName: "",
  autoAsk: false,
  autoCap: 100,
  autoDay: "",
  autoCount: 0,
  trashCopies: false,
  watched: ["~/Downloads"],
  placed: false,
  claudeDraft: "claude-sonnet-5-5",
  claudeRead: "claude-sonnet-5-5",
  claudeEffort: "",
};
/* Models a page may ask for; each falls back to its tier if the viewer can't use it. */
export const MODELS = [
  { id: "inherit", label: "Same model as my Claude chat", tier: "inherit" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 · fastest", tier: "quick" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 · balanced", tier: "default" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 · most capable", tier: "complex" },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", tier: "complex" },
];
/* Options for a Claude call: "draft" (writing rules and prompts) or "read" (deciding about files). */

export const S = {
  mode: "demo",
  io: null,
  desktop: null,
  sample: null,
  ready: false,
  modelTiers: [],
  rules: [],
  activity: [],
  arrivals: [],
  sortedToday: null,
  known: {},
  skip: {},
  waiting: [],
  ai: {},
  settings: clone(DEFAULT_SETTINGS),
  actTab: "sorted",
  paused: false,
  folderErr: {},
  ask: null,
  askPlan: null,
  subfolders: {},
  lastTick: 0,
  view: "rules",
  groq: { saved: false, tail: "" },
  images: false,
};
export const fileKey = (folder, f) => folder + "/" + f.name + ":" + (f.size || 0);
