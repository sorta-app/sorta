import assert from "node:assert/strict";
import { test } from "node:test";

import { LIMITS, batchStats, clearHistory, record, recordUndo, sortedToday } from "../src/core/history.js";
import { S } from "../src/core/state.js";
import { Store } from "../src/core/store.js";
import { freshState } from "./helpers.mjs";

const DAY = 864e5;
const act = (o = {}) => ({ id: Math.random().toString(36), t: Date.now(), name: "a.pdf", op: "move", ...o });

test("today's count keeps going past the length of the list", () => {
  freshState();
  for (let i = 0; i < LIMITS.activity + 25; i++) record(act());
  assert.equal(S.activity.length, LIMITS.activity, "the list keeps the newest");
  assert.equal(sortedToday(), LIMITS.activity + 25, "the count doesn't stop there");
});

test("today's count: skips and errors don't count, Undo takes one off, yesterday's Undo doesn't", () => {
  freshState();
  const old = act({ t: Date.now() - 2 * DAY });
  record(old);
  record(act({ op: "skip" }));
  record(act({ op: "error" }));
  const moved = act();
  record(moved);
  record(act({ op: "trash" }));
  assert.equal(sortedToday(), 2);
  recordUndo(moved);
  recordUndo(old);
  assert.equal(sortedToday(), 1);
  clearHistory("sorted");
  assert.equal(S.activity.length, 0);
  assert.equal(sortedToday(), 1, "clearing the list doesn't unsort anything");
});

test("a batch's numbers come from the whole history, not the page on screen", () => {
  freshState();
  for (let i = 0; i < 266; i++) record(act({ batch: "b1" }));
  for (let i = 0; i < 4; i++) record(act({ batch: "b1", op: "skip" }));
  record(act({ batch: "b1", op: "error" }));
  for (let i = 0; i < 70; i++) recordUndo(S.activity[S.activity.length - 1 - i]);
  assert.deepEqual(batchStats().get("b1"), { n: 271, sorted: 266, open: 196, skipped: 4, failed: 1 });
});

/** A data folder in memory, for Store. */
function dataFolder(files = {}) {
  const fs = new Map(Object.entries(files));
  S.mode = "app";
  S.io = {
    dataDir: "/data",
    pretty: (p) => p,
    readText: async (p) => {
      if (!fs.has(p)) throw new Error("ENOENT: no such file " + p);
      return fs.get(p);
    },
    writeText: async (p, s) => void fs.set(p, s),
    rename: async (a, b) => {
      fs.set(b, fs.get(a));
      fs.delete(a);
    },
  };
  return fs;
}
const saved = () => new Promise((r) => setTimeout(r, 500)); // Store.save waits 400 ms for more changes

test("history moves out of state.json into history.json, and nothing is lost", async () => {
  freshState();
  const old = Array.from({ length: 500 }, () => act());
  const fs = dataFolder({
    "/data/state.json": JSON.stringify({ v: 1, rules: [], activity: old, arrivals: [{ t: 1, name: "x" }] }),
  });
  assert.equal(await Store.load(), true);
  assert.equal(S.activity.length, 500);
  assert.equal(sortedToday(), 500, "the count starts from what older versions kept");

  record(act());
  Store.save();
  await saved();
  const state = JSON.parse(fs.get("/data/state.json"));
  const history = JSON.parse(fs.get("/data/history.json"));
  assert.equal(state.activity, undefined);
  assert.equal(history.activity.length, 501);
  assert.equal(history.arrivals.length, 1);
  assert.equal(history.sortedToday.n, 501);

  freshState();
  dataFolder(Object.fromEntries(fs));
  await Store.load();
  assert.equal(S.activity.length, 501);
  assert.equal(sortedToday(), 501);
});

test("an unreadable history.json is set aside, and the rules still load", async () => {
  freshState();
  const fs = dataFolder({
    "/data/state.json": JSON.stringify({ v: 1, rules: [{ name: "PDFs", folder: "~/Downloads", when: [] }] }),
    "/data/history.json": "{ not json",
  });
  assert.equal(await Store.load(), true);
  assert.equal(S.rules.length, 1);
  assert.equal(S.activity.length, 0);
  assert.equal(fs.has("/data/history.json"), false);
  assert.ok([...fs.keys()].some((k) => k.startsWith("/data/history.json.unreadable-")));
});
