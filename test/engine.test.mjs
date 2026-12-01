import assert from "node:assert/strict";
import { test } from "node:test";

import * as E from "../src/engine/index.js";

const files = {
  "google.xml": `<?xml version="1.0" encoding="UTF-8"?>\n<!-- feed -->\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><item><g:id>1</g:id></item></channel></rss>`,
  "yml.xml": `\uFEFF<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE yml_catalog SYSTEM "shops.dtd">\n<yml_catalog date="2026-11-28 10:00"><shop><offers><offer id="1"/></offers></shop></yml_catalog>`,
  "sitemap.xml": `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url/></urlset>`,
  "fb.csv": `id,title,description,availability,condition,price,link,image_link,brand\n1,Lamp,"Nice, warm",in stock,new,10 USD,https://x,https://y,Acme`,
  "tiktok.tsv": `sku_id\ttitle\tdescription\tavailability\tcondition\tprice\tlink\timage_link\tbrand\nA1\tLamp\t…`,
  "bank.csv": `Date,Description,Amount,Balance\n2026-11-01,Coffee,-3.5,100`,
  "pack.zip": null,
  "photos.zip": null,
  "Screenshot 2026-11-27 at 14.02.11.png": "",
};
const archives = {
  "pack.zip": ["Glitch Titles/", "Glitch Titles/Glitch_Titles.aep", "__MACOSX/Glitch Titles/._Glitch_Titles.aep"],
  "photos.zip": ["IMG_1.HEIC", "__MACOSX/._x.aep"],
};
const loaders = {
  head: async (p) => files[p.split("/").pop()] || "",
  archive: async (p) => archives[p.split("/").pop()] || [],
};
const facts = (name, extra = {}) =>
  E.makeFacts("/Users/me/Downloads", { name, size: 1000, mtimeMs: Date.UTC(2026, 10, 28, 12), ...extra }, loaders);

const feeds = E.normalizeRule(E.PRESETS.find((p) => p.key === "feeds").rule).rule;
const ae = E.normalizeRule(E.PRESETS.find((p) => p.key === "ae").rule).rule;

test("feed rule catches known formats only", async () => {
  for (const [n, want] of [
    ["google.xml", true],
    ["yml.xml", true],
    ["fb.csv", true],
    ["tiktok.tsv", true],
    ["sitemap.xml", false],
    ["bank.csv", false],
    ["pack.zip", false],
  ]) {
    const { result } = await E.evaluate(feeds, facts(n));
    assert.equal(result, want, n);
  }
});

test("archive rule looks inside and ignores __MACOSX", async () => {
  assert.equal((await E.evaluate(ae, facts("pack.zip"))).result, true);
  assert.equal((await E.evaluate(ae, facts("photos.zip"))).result, false);
  assert.equal((await E.evaluate(ae, facts("google.xml"))).result, false);
});

test("xml parsing skips BOM, comments and doctype", () => {
  assert.equal(E.parseXmlHead(files["yml.xml"]).root, "yml_catalog");
  assert.deepEqual(E.parseXmlHead(files["google.xml"]).ns, ["http://base.google.com/ns/1.0"]);
  assert.equal(E.parseXmlHead("hello").root, "");
});

test("csv header handles quotes and delimiters", () => {
  assert.deepEqual(E.parseHeader('"Id";"Title";Price\n1;2;3'), ["id", "title", "price"]);
  assert.deepEqual(E.parseHeader("a\tb\tc"), ["a", "b", "c"]);
  assert.deepEqual(E.parseHeader("<rss>"), []);
});

test("destinations never leave the watched folder", () => {
  assert.equal(E.safeRel("./feeds", "~/Downloads"), "feeds");
  assert.equal(E.safeRel("~/Downloads/feeds/{year}", "~/Downloads"), "feeds/{year}");
  assert.equal(E.safeRel("feeds\\2026", "~/Downloads"), "feeds/2026");
  for (const bad of ["../x", "feeds/../../x", "/tmp/x", "~/Documents/x", "C:/x", "", ".", "~/Downloads"]) {
    assert.throws(() => E.safeRel(bad, "~/Downloads"), undefined, bad);
  }
  assert.equal(E.isInside("/Users/me/Downloads/feeds", "/Users/me/Downloads"), true);
  assert.equal(E.isInside("/Users/me/Downloads-old/x", "/Users/me/Downloads"), false);
  assert.equal(E.isInside("/Users/me/Downloads", "/Users/me/Downloads"), false);
});

test("normalize drops bad parts and refuses absolute destinations", () => {
  const r = E.normalizeRule({
    folder: "Downloads",
    when: [{ type: "ext", values: ".XML, csv" }, { type: "bogus" }, { type: "name", op: "regex", value: "(" }],
    action: { to: "/etc" },
  });
  assert.equal(r.rule.folder, "~/Downloads");
  assert.deepEqual(r.rule.when[0].values, ["xml", "csv"]);
  assert.equal(r.dropped.length, 2);
  assert.ok(r.error);
});

test("ai conditions return unknown until answered", async () => {
  const rule = E.normalizeRule({
    when: [
      { type: "kind", values: ["document"] },
      { type: "ai", question: "Is this an invoice?" },
    ],
    action: { to: "Invoices" },
  }).rule;
  const f = facts("inv.pdf");
  assert.equal((await E.evaluate(rule, f)).result, null);
  const k = E.aiKey("Is this an invoice?");
  assert.equal((await E.evaluate(rule, f, { [k]: true })).result, true);
  assert.equal((await E.evaluate(rule, f, { [k]: false })).result, false);
  // deterministic failure short-circuits before Claude is needed
  assert.equal((await E.evaluate(rule, facts("a.png"))).result, false);
});

test("templates and renames keep the extension", () => {
  const rule = E.normalizeRule({
    when: [{ type: "ext", values: ["png"] }],
    action: { to: "Shots/{year}-{month}", rename: "shot {date}" },
  }).rule;
  const p = E.plan(rule, facts("Screenshot 2026-11-27 at 14.02.11.png"));
  assert.equal(p.dir, "Shots/2026-11");
  assert.equal(p.fileName, "shot 2026-11-28.png");
});

test("either/or: a .psd, or an archive with a .psd inside", async () => {
  const rule = E.normalizeRule(E.PRESETS.find((p) => p.key === "psd").rule).rule;
  archives["mockups.zip"] = ["Mockups/Phone.psd", "Mockups/readme.txt"];
  assert.equal((await E.evaluate(rule, facts("poster.psd"))).result, true);
  assert.equal((await E.evaluate(rule, facts("mockups.zip"))).result, true);
  assert.equal((await E.evaluate(rule, facts("photos.zip"))).result, false);
  assert.equal((await E.evaluate(rule, facts("poster.png"))).result, false);
});

test("xlsx first row comes from shared strings and inline strings", () => {
  const sheet = `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>1</v></c><c r="B1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Image_Link</t></is></c><c r="D1"/></row><row r="2"><c r="A2"><v>5</v></c></row></sheetData></worksheet>`;
  const shared = `<sst><si><t>Title</t></si><si><r><t>i</t></r><r><t>d</t></r></si></sst>`;
  assert.deepEqual(E.parseXlsxHeader(sheet, shared), ["id", "title", "image_link"]);
});

test("download source and age", async () => {
  const day = 864e5;
  const src = E.normalizeRule({
    when: [{ type: "source", values: ["https://Merchants.Google.com/"] }],
    action: { to: "feeds" },
  }).rule;
  const withSrc = E.makeFacts(
    "/d",
    { name: "f.xml", size: 1, mtimeMs: Date.now() },
    { ...loaders, source: async () => ["https://merchants.google.com/mc/x?a=1"] },
  );
  assert.equal((await E.evaluate(src, withSrc)).result, true);
  assert.equal((await E.evaluate(src, facts("f.xml"))).result, false);
  const old = E.normalizeRule({ when: [{ type: "age", op: "gt", days: 14 }], action: { op: "trash" } });
  assert.equal(old.error, "");
  assert.equal(old.rule.action.to, "");
  assert.equal((await E.evaluate(old.rule, facts("a.dmg", { birthtimeMs: Date.now() - 20 * day }))).result, true);
  assert.equal((await E.evaluate(old.rule, facts("a.dmg", { birthtimeMs: Date.now() - 2 * day }))).result, false);
  assert.deepEqual(E.plan(old.rule, facts("a.dmg")), { trash: true, dir: "", fileName: "a.dmg" });
});

test("values from the file fill tokens", async () => {
  const rule = E.normalizeRule({
    when: [{ type: "xml", root: ["yml_catalog"] }],
    action: {
      to: "feeds/{shop}",
      rename: "{shop}_{date}",
      fields: [
        { name: "shop", from: "text", pattern: "<name>([^<]+)</name>" },
        { name: "date", pattern: "x" },
      ],
    },
  });
  assert.equal(rule.rule.action.fields.length, 1); // {date} is built in
  files["shop.xml"] = `<?xml version="1.0"?><yml_catalog><shop><name>Lumen / Home</name></shop></yml_catalog>`;
  const F = facts("shop.xml");
  const extra = await E.tokenExtras(rule.rule, F);
  assert.deepEqual(extra, { shop: "Lumen Home" });
  assert.deepEqual(E.plan(rule.rule, F, extra), { dir: "feeds/Lumen Home", fileName: "Lumen Home_2026-11-28.xml" });
  assert.equal(E.plan(rule.rule, F, { shop: "" }).dir, "feeds/unknown");
});

test("action options default sensibly", () => {
  const a = E.normalizeRule({
    when: [{ type: "ext", values: ["zip"] }],
    action: { to: "x", unzip: true, trashArchive: true, onConflict: "bogus" },
  }).rule.action;
  assert.equal(a.mkdir, true);
  assert.equal(a.onConflict, "keep");
  assert.equal(a.unzip, true);
  assert.equal(a.trashArchive, true);
  assert.equal(
    E.normalizeRule({ when: [{ type: "ext", values: ["zip"] }], action: { to: "x", mkdir: false } }).rule.action.mkdir,
    false,
  );
});

test("descriptions read as sentences", () => {
  assert.equal(E.describeLeaf({ type: "ext", values: ["xml", "csv", "tsv"] }).text, "ends in .xml, .csv or .tsv");
  assert.equal(
    E.describeLeaf({ type: "archive", ext: ["aep", "aepx"], name: "" }).text,
    "is an archive with a .aep file or a .aepx file inside",
  );
  assert.equal(
    E.describeLeaf({ type: "name", op: "starts", value: "IMG", not: true }).text,
    "name doesn't start with “IMG”",
  );
});

test("Claude picks the subfolder: waits, then lands inside the watched folder", async () => {
  const { rule, error } = E.normalizeRule({
    folder: "~/Downloads",
    when: [{ type: "ext", values: ["pdf"] }],
    action: {
      to: "docs",
      classify: { categories: ["resumes", { name: "Invoices", hint: "bills" }, "invoices", "../etc", ""], other: "" },
    },
  });
  assert.equal(error, "");
  assert.equal(rule.action.to, "docs/{category}");
  assert.deepEqual(
    rule.action.classify.categories.map((c) => c.name),
    ["resumes", "Invoices", "etc"],
  );
  assert.equal(rule.action.classify.other, "other");
  const F = { name: "a.pdf", ext: "pdf", size: 10 };
  assert.equal((await E.evaluate(rule, F, {})).result, null);
  const pick = async (answer) => (await E.evaluate(rule, F, { [E.catKey(rule)]: answer })).category;
  assert.equal(await pick("invoices"), "Invoices");
  assert.equal(await pick("tax forms"), "other");
  assert.equal(await pick("../../x"), "other");
  const p = E.plan(rule, F, await E.tokenExtras(rule, F, { category: await pick("resumes") }));
  assert.equal(p.dir, "docs/resumes");
  // grow: a new name is used, cleaned so it stays one folder deep
  const g = E.normalizeRule({
    folder: "~/Downloads",
    when: [{ type: "ext", values: ["pdf"] }],
    action: { to: "sorted/{category}/{year}", classify: { categories: [] } },
  }).rule;
  assert.equal(g.action.classify.grow, true);
  const gc = (await E.evaluate(g, F, { [E.catKey(g)]: "tax/forms" })).category;
  assert.equal(gc, "tax forms");
  assert.match(E.plan(g, F, await E.tokenExtras(g, F, { category: gc })).dir, /^sorted\/tax forms\/\d{4}$/);
  // a txt file doesn't match, so Claude isn't asked
  assert.equal((await E.evaluate(rule, { name: "a.txt", ext: "txt", size: 1 }, {})).result, false);
});

test("a bare list of conditions (the dry run's name check) evaluates without an action", async () => {
  const r = await E.evaluate({ when: [{ type: "ext", values: ["pdf"] }] }, { name: "a.pdf", ext: "pdf", size: 1 });
  assert.equal(r.result, true);
});

test("subfolder names: singular and plural are the same; a settled pick is used as is", async () => {
  const r = E.normalizeRule({
    folder: "~/Downloads",
    when: [{ type: "ext", values: ["pdf"] }],
    action: { to: "docs", classify: { categories: ["invoices", "Invoice", "receipts"] } },
  }).rule;
  assert.deepEqual(
    r.action.classify.categories.map((c) => c.name),
    ["invoices", "receipts"],
  );
  const F = { name: "a.pdf", ext: "pdf", size: 1 };
  assert.equal((await E.evaluate(r, F, { [E.catKey(r)]: { name: "passport" } })).category, "passport");
  assert.equal((await E.evaluate(r, F, { [E.catKey(r)]: { name: "../" } })).category, "other");
  assert.equal(E.pickCategory(r, "Invoice"), "invoices");
  assert.equal(E.pickCategory(r, "receipt"), "receipts");
  assert.equal(E.pickCategory(r, "contracts"), "other");
});

test("Claude's name: the rule waits for it, then renames with it; the extension stays", async () => {
  const r = E.normalizeRule({
    folder: "~/Downloads",
    when: [{ type: "ext", values: ["pdf"] }],
    action: { to: "docs", rename: "{title}" },
  }).rule;
  assert.equal(E.needsTitle(r), true);
  const F = E.makeFacts("/Users/me/Downloads", { name: "scan_0034.pdf", size: 10, mtimeMs: 0 }, loaders);
  assert.equal((await E.evaluate(r, F, {})).result, null);
  const ev = await E.evaluate(r, F, { [E.titleKey(r)]: { name: "2025-03 Invoice: Acme/Corp.pdf" } });
  assert.equal(ev.result, true);
  assert.equal(ev.title, "2025-03 Invoice  Acme Corp".replace(/\s+/g, " "));
  const p = E.plan(r, F, await E.tokenExtras(r, F, { title: ev.title }));
  assert.equal(p.fileName, "2025-03 Invoice Acme Corp.pdf");
  // no name from Claude: the old name stays
  assert.equal(E.plan(r, F, await E.tokenExtras(r, F, { title: "" })).fileName, "scan_0034.pdf");
  // a rule without {title} never waits for a name
  const plain = E.normalizeRule({
    folder: "~/Downloads",
    when: [{ type: "ext", values: ["pdf"] }],
    action: { to: "docs" },
  }).rule;
  assert.equal((await E.evaluate(plain, F, {})).result, true);
});

test("exact copy: asks the loader, and is false without one", async () => {
  const r = E.normalizeRule({ folder: "~/Downloads", when: [{ type: "dupe" }], action: { op: "trash" } }).rule;
  assert.deepEqual(r.when, [{ type: "dupe" }]);
  const withOrig = E.makeFacts(
    "/d",
    { name: "a (1).pdf", size: 5, mtimeMs: 0 },
    { ...loaders, dupe: async () => "a.pdf" },
  );
  const alone = E.makeFacts("/d", { name: "b.pdf", size: 5, mtimeMs: 0 }, { ...loaders, dupe: async () => "" });
  const none = E.makeFacts("/d", { name: "c.pdf", size: 5, mtimeMs: 0 }, loaders);
  assert.equal((await E.evaluate(r, withOrig)).result, true);
  assert.equal((await E.evaluate(r, alone)).result, false);
  assert.equal((await E.evaluate(r, none)).result, false);
  assert.match(E.describeLeaf({ type: "dupe" }).text, /exact copy/);
});

test("conditions read as one sentence, the same words the cards show as chips", () => {
  const r = E.normalizeRule(E.PRESETS.find((p) => p.key === "psd").rule).rule;
  assert.equal(E.describeConditions(r), "When a file is one of Photoshop file or Archive with a PSD inside");
  assert.equal(
    E.describeConditions(r, { detail: true }),
    "When a file is one of Photoshop file · ends in .psd or .psb or Archive with a PSD inside · is an archive with a .psd file or a .psb file inside",
  );
});
