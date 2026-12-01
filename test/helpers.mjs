/* Test setup for the core: a fresh state on the demo's in-memory folders (src/io/mock.js). */
import * as E from "../src/engine/index.js";
import { on } from "../src/core/events.js";
import { DEFAULT_SETTINGS, S } from "../src/core/state.js";
import { MockIO } from "../src/io/mock.js";

export function freshState(rules = []) {
  Object.assign(S, {
    mode: "demo",
    io: MockIO(),
    host: null,
    sample: null,
    ready: true,
    rules,
    activity: [],
    arrivals: [],
    sortedToday: null,
    known: {},
    skip: {},
    waiting: [],
    ai: {},
    subfolders: {},
    settings: structuredClone(DEFAULT_SETTINGS),
    paused: false,
    folderErr: {},
    ask: null,
    images: false,
  });
  return S;
}

export const rule = (raw) => E.normalizeRule({ folder: "~/Downloads", on: true, ...raw }).rule;

export async function entry(name, folder = "~/Downloads") {
  const st = await S.io.stat(`${folder}/${name}`);
  return { name, size: st.size, mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs };
}

export const names = async (dir) => (await S.io.list(dir)).map((e) => e.name).sort();
export const exists = (p) => S.io.exists(p);

/** Collects the core's events of one type while a test runs; call the result to stop. */
export function collect(type) {
  const seen = [];
  const off = on(type, (d) => seen.push(d));
  return Object.assign(seen, { off });
}
