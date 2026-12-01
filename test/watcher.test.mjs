import assert from "node:assert/strict";
import { test } from "node:test";

import * as E from "../src/engine/index.js";
import { askClaude } from "../src/core/ai/ask.js";
import { mockSample } from "../src/core/ai/mock-sample.js";
import { S } from "../src/core/state.js";
import { tick } from "../src/core/watcher.js";
import { collect, exists, freshState, names, rule } from "./helpers.mjs";

const preset = (key) => rule(structuredClone(E.PRESETS.find((p) => p.key === key).rule));

test("files already there stay; a new file is sorted once it has settled", async () => {
  freshState([preset("feeds")]);
  const before = await names("~/Downloads");
  await tick(); // first look: everything here is known and stays
  assert.deepEqual(await names("~/Downloads"), before);

  const notices = collect("notice");
  const name = S.io.simulateArrival(); // merchant_feed_dec.xml, a Google Merchant feed
  await tick(); // seen once
  assert.equal(await exists(`~/Downloads/${name}`), true);
  await tick(); // same size and date twice: it has settled
  notices.off();
  assert.equal(await exists(`~/Downloads/feeds/${name}`), true);
  assert.equal(S.arrivals[0].result, "sorted");
  assert.match(notices[0].text, /^Sorted /);
});

test("a file a rule can't take is logged with the reason", async () => {
  freshState([preset("feeds")]);
  await tick();
  S.io.simulateArrival();
  S.io.simulateArrival(); // Brand_Kit_2026.zip: a .zip, but no feed inside
  await tick();
  await tick();
  const kit = S.arrivals.find((a) => a.name === "Brand_Kit_2026.zip");
  assert.equal(kit.result, "none");
  assert.match(kit.reasons[0].why, /^Fails: Known feed format/);
});

test("a rule with an AI question: the file waits, then the AI's yes sorts it", async () => {
  freshState([preset("invoices")]);
  S.sample = mockSample();
  await tick();
  for (let i = 0; i < 3; i++) S.io.simulateArrival(); // invoice_dec.pdf is the third
  await tick();
  await tick();
  assert.deepEqual(
    S.waiting.map((w) => w.name),
    ["invoice_dec.pdf"],
  );

  const asks = collect("ask");
  await askClaude(S.waiting.slice());
  asks.off();
  assert.equal(S.waiting.length, 0);
  assert.equal(asks.at(-1).run.done, true);
  const year = new Date((await S.io.stat(S.activity[0].to)).mtimeMs).getFullYear();
  assert.equal(S.activity[0].to, `/Users/you/Downloads/invoices/${year}/invoice_dec.pdf`);
  assert.match(S.activity[0].note, /invoice/);
});
