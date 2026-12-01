import assert from "node:assert/strict";
import { test } from "node:test";

import { singleTextName } from "../src/io/blobs.js";

test("a zipped feed: the one text file inside, ignoring macOS litter", () => {
  assert.equal(singleTextName(["feed.xml"]), "feed.xml");
  assert.equal(singleTextName(["feed/", "feed/feed.csv", "__MACOSX/feed/._feed.csv"]), "feed/feed.csv");
  assert.equal(singleTextName(["a.xml", "b.xml", "c.xml", "d.xml"]), null, "more than three files is a pack");
  assert.equal(singleTextName(["photo.jpg"]), null);
});

test("an entry named like an option is never read (helpers could take it for one)", () => {
  assert.equal(singleTextName(["--use-compress-program=touch x.txt"]), null);
  assert.equal(singleTextName(["-x.csv"]), null);
});
