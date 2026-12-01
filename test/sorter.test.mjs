import assert from "node:assert/strict";
import { test } from "node:test";

import { factsFor } from "../src/core/facts.js";
import { sortedToday } from "../src/core/history.js";
import { perform, undo, undoBatch } from "../src/core/sorter.js";
import { S } from "../src/core/state.js";
import { collect, entry, exists, freshState, rule } from "./helpers.mjs";

const pdfs = (o = {}) => rule({ when: [{ type: "ext", values: ["pdf"] }], action: { op: "move", to: "docs", ...o } });

async function sort(r, name, opts) {
  return perform(r, factsFor(r.folder, await entry(name)), opts);
}

test("move: the file lands in the subfolder, and Undo puts it back and leaves it alone", async () => {
  const r = pdfs();
  freshState([r]);
  const sorted = collect("sorted");
  const res = await sort(r, "invoice_INV-2041.pdf");
  sorted.off();
  assert.equal(res.ok, true);
  assert.equal(await exists("~/Downloads/docs/invoice_INV-2041.pdf"), true);
  assert.equal(await exists("~/Downloads/invoice_INV-2041.pdf"), false);
  assert.equal(S.activity[0].op, "move");
  assert.equal(r.sorted, 1);
  assert.equal(sorted.length, 1, "the interface hears about it, to animate it");
  assert.equal(sortedToday(), 1);

  await undo(S.activity[0]);
  assert.equal(await exists("~/Downloads/invoice_INV-2041.pdf"), true);
  assert.equal(await exists("~/Downloads/docs/invoice_INV-2041.pdf"), false);
  assert.equal(S.activity[0].undone, true);
  assert.equal(S.skip["~/Downloads"]["invoice_INV-2041.pdf"], 1, "no rule takes it again");
  assert.equal(r.sorted, 0);
  assert.equal(sortedToday(), 0);
});

test("a name that's taken: keep both, skip, or replace (and Undo brings the old one back)", async () => {
  for (const onConflict of ["keep", "skip", "replace"]) {
    const r = pdfs({ onConflict });
    freshState([r]);
    await S.io.mkdirp("~/Downloads/docs");
    await S.io.copy("~/Downloads/brief_v3.docx", "~/Downloads/docs/invoice_INV-2041.pdf"); // 48 KB, not the PDF
    const res = await sort(r, "invoice_INV-2041.pdf");
    const inDocs = (await S.io.list("~/Downloads/docs")).map((e) => e.name).sort();
    if (onConflict === "keep") {
      assert.equal(res.act.newName, "invoice_INV-2041 (2).pdf");
      assert.deepEqual(inDocs, ["invoice_INV-2041 (2).pdf", "invoice_INV-2041.pdf"]);
    } else if (onConflict === "skip") {
      assert.equal(res.ok, false);
      assert.equal(res.skipped, true);
      assert.equal(await exists("~/Downloads/invoice_INV-2041.pdf"), true, "the new one stays where it was");
    } else {
      assert.equal(res.act.replaced, true);
      assert.equal((await S.io.stat("~/Downloads/docs/invoice_INV-2041.pdf")).size, 120000);
      assert.equal(await exists("/Users/you/.Trash/invoice_INV-2041.pdf"), true);
      await undo(res.act);
      assert.equal((await S.io.stat("~/Downloads/invoice_INV-2041.pdf")).size, 120000, "the new one is back");
      assert.equal((await S.io.stat("~/Downloads/docs/invoice_INV-2041.pdf")).size, 48000, "and so is the old one");
    }
  }
});

test("Undo never takes another file of the same name out of the Trash", async () => {
  const r = rule({ when: [{ type: "kind", values: ["installer"] }], action: { op: "trash" } });
  freshState([r]);
  const res = await sort(r, "Zoom-6.2.dmg");
  assert.equal(res.act.op, "trash");
  // the person trashes a different file with the same name; the Trash now holds theirs
  await S.io.copy("~/Desktop/notes.txt", "~/Desktop/Zoom-6.2.dmg");
  await S.io.trash("~/Desktop/Zoom-6.2.dmg");
  await assert.rejects(undo(res.act), /isn't in the Trash/);
  assert.equal(await exists("~/Downloads/Zoom-6.2.dmg"), false);
  assert.equal((await S.io.stat("/Users/you/.Trash/Zoom-6.2.dmg")).size, 2000, "their file stays in the Trash");
});

test("a destination outside the watched folder is refused and nothing moves", async () => {
  const r = pdfs();
  r.action.to = "../Documents"; // as if a saved rule had been edited by hand
  freshState([r]);
  const res = await sort(r, "invoice_INV-2041.pdf");
  assert.equal(res.ok, false);
  assert.match(res.error, /above the watched folder/);
  assert.equal(await exists("~/Downloads/invoice_INV-2041.pdf"), true);
  assert.equal(S.activity[0].op, "error");
});

test("Undo all puts back a whole batch and says how many", async () => {
  const r = rule({ when: [{ type: "ext", values: ["dmg"] }], action: { op: "move", to: "Installers" } });
  freshState([r]);
  for (const n of ["Zoom-6.2.dmg", "Figma-125.3.dmg"]) await sort(r, n, { batch: "b1" });
  assert.deepEqual(await undoBatch("b1"), { done: 2, total: 2 });
  assert.equal(await exists("~/Downloads/Zoom-6.2.dmg"), true);
  assert.equal(await exists("~/Downloads/Figma-125.3.dmg"), true);
});
